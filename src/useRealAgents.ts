import { GATE_TOOL } from './core/permissions';
import type { TeacherConfig } from './core/teacherBrain';
import { useCallback, useEffect, useRef, useState, type Dispatch } from 'react';
import { z } from 'zod';
import type { Action } from './core/engine';
import {
  BranchSchema,
  BUDGET_TOKENS,
  buildPrompt,
  CliStatusSchema,
  FeedBatchSchema,
  feedItems,
  isRealProvider,
  type CliStatus,
  type FeedBatch,
  type FeedSnapshot,
  type LiveEvent,
  type RealProvider,
} from './core/live';
import type { ClassroomState, Task } from './core/types';
import { autoDecision } from './core/policy';
import { isLongTask, taskNotes } from './core/odd';
import {
  DEFAULT_LEVELS,
  LevelTableSchema,
  ModelNameSchema,
  resolveLevel,
  type LevelPlan,
  type LevelTable,
} from './core/levels';
import { desktopBridge } from './desktop';
import {
  FileReadResultSchema,
  FileWriteResultSchema,
  type FileReadResult,
  type FileSource,
  type FileWriteRequest,
  type FileWriteResult,
} from './core/files';

const EditorListSchema = z.object({
  installed: z.array(z.string().max(100)).max(40),
  chosen: z.string().max(100).nullable(),
});
type EditorList = z.infer<typeof EditorListSchema>;
const OpenFileResultSchema = z
  .object({ chooseEditor: z.array(z.string().max(100)).max(40).nullable() })
  .optional();

/** Lo que ha contado un alumno real en una tarea, en orden. */
export interface LiveEntry {
  id: number;
  event: LiveEvent;
}

/** Lo que pasó al aprobar una entrega real: el commit en su rama y dónde fusionarla. */
const ApprovalSchema = z.object({
  taskId: z.string(),
  commit: z
    .string()
    .regex(/^[0-9a-f]{4,40}$/)
    .nullable()
    .default(null),
  branch: z.string().max(200).default(''),
  base: z.string().max(200).nullable().default(null),
});
export type Approval = z.infer<typeof ApprovalSchema>;

const RepoFilesSchema = z.object({
  files: z.array(z.string().max(1000)).max(5000),
  total: z.number().int().nonnegative(),
  changed: z.array(z.string().max(1000)).max(2000).default([]),
});

/** Electron envuelve los errores: «Error invoking remote method 'x': Error: lo que importa». */
function ipcError(error: unknown): string {
  const text = String(error);
  return (text.split(/Error: /).at(-1) ?? text).slice(0, 300);
}

/**
 * Las ramas de las tareas de las que depende que aprobaste con cambios (las
 * que tienen commit). Su rama nueva sale de tu HEAD con estas juntadas.
 */
export function approvedBases(tasks: readonly Task[], task: Task): string[] {
  const bases: string[] = [];
  for (const id of task.dependsOn) {
    const dep = tasks.find((t) => t.id === id);
    if (!dep || dep.status !== 'terminada' || dep.changes.length === 0 || !dep.branch) continue;
    if (BranchSchema.safeParse(dep.branch).success) bases.push(dep.branch);
  }
  return bases.slice(0, 10);
}

/** Máximo de entradas por tarea que se guardan en memoria. */
const MAX_LIVE_ENTRIES = 500;

/**
 * Une el aula con los alumnos reales del proceso principal: lanza el CLI
 * cuando el motor le da una tarea a un alumno real, recoge lo que cuenta y
 * avisa al motor cuando termina. Sin la app de escritorio no hay puente ni alumnos.
 */
export function useRealAgents(
  state: ClassroomState,
  send: Dispatch<Action>,
  loaded: boolean,
  /** Lo que el proceso principal tenía al cargar la ventana (null: nada o sin app). */
  snapshot: FeedSnapshot | null,
  /** Cada vez que se sabe algo de los CLI (que no cambie entre repintados). */
  onClis: (clis: CliStatus | null) => void,
) {
  const bridge = desktopBridge();
  const [repo, setRepo] = useState<string | null>(null);
  const [repoError, setRepoError] = useState<string | null>(null);
  const [fileList, setFileList] = useState<{
    repo: string;
    files: string[];
    total: number;
    /** Los que tienes cambiados en tu copia de trabajo, sin confirmar. */
    changed: string[];
  } | null>(null);
  /** Sube al guardar un archivo, para volver a pedir la lista con sus marcas. */
  const [filesVersion, setFilesVersion] = useState(0);
  const repoFiles = repo && fileList?.repo === repo ? fileList : null;
  const [clis, setClis] = useState<CliStatus | null>(null);
  /** Si ya han respondido una vez (o no hay app a la que preguntar). */
  const [clisKnown, setClisKnown] = useState(() => bridge === undefined);
  const [live, setLive] = useState<Record<string, LiveEntry[]>>({});
  const [taskErrors, setTaskErrors] = useState<Record<string, string>>({});
  const [approvals, setApprovals] = useState<Approval[]>([]);
  /** Tareas con su CLI lanzado, y en qué vuelta (cuántas veces había seguido tras un permiso). */
  const started = useRef(new Map<string, number>());
  const nextId = useRef(1);
  /** Tu nivel de permisos y tus reglas de ahora, para decidir al momento en vivo. */
  const policy = useRef(state.permissions);

  /** Tu tabla de niveles (de serie fuera de la app). */
  const [levels, setLevelsState] = useState<LevelTable>(DEFAULT_LEVELS);
  /** Ningún alumno arranca hasta leer tu tabla: si no, usaría la de serie. */
  const [levelsLoaded, setLevelsLoaded] = useState(false);
  useEffect(() => {
    bridge?.getLevels().then(
      (raw) => {
        setLevelsState(LevelTableSchema.safeParse(raw).data ?? DEFAULT_LEVELS);
        setLevelsLoaded(true);
      },
      () => setLevelsLoaded(true),
    );
  }, [bridge]);
  const saveLevels = useCallback(
    (table: LevelTable) => {
      const parsed = LevelTableSchema.safeParse(table);
      if (!parsed.success) return;
      setLevelsState(parsed.data);
      void bridge?.setLevels(parsed.data).catch(() => undefined);
    },
    [bridge],
  );

  useEffect(() => {
    policy.current = state.permissions;
  }, [state.permissions]);

  /** Cada consulta lleva un número: si dos se cruzan, vale la última. */
  const clisAsked = useRef(0);
  const takeClis = useCallback(
    (raw: unknown) => {
      const status = CliStatusSchema.safeParse(raw).data ?? null;
      setClis(status);
      setClisKnown(true);
      onClis(status);
    },
    [onClis],
  );
  /** Vuelve a mirar los CLI: su versión y si tienen la sesión iniciada. */
  const refreshClis = useCallback(() => {
    const mine = ++clisAsked.current;
    const take = (raw: unknown) => {
      if (mine === clisAsked.current) takeClis(raw);
    };
    bridge?.cliStatus().then(take, () => take(null));
  }, [bridge, takeClis]);

  // Si falla un alumno, el proceso principal lo mira antes de contarlo y avisa por aquí.
  useEffect(
    () =>
      bridge?.onClis((raw) => {
        clisAsked.current += 1;
        takeClis(raw);
      }),
    [bridge, takeClis],
  );

  // Al abrir y al volver a la ventana: quizá vienes de iniciar sesión en tu terminal.
  useEffect(() => {
    refreshClis();
    window.addEventListener('focus', refreshClis);
    return () => window.removeEventListener('focus', refreshClis);
  }, [refreshClis]);

  /** El último número aplicado: un lote o un elemento repetido no se aplica dos veces. */
  const lastSeen = useRef<{ run: string; seq: number } | null>(null);
  /** Lotes que llegaron antes de tener el aula cargada y al día. */
  const waiting = useRef<FeedBatch[]>([]);
  const caughtUpRef = useRef(false);
  /** Ningún alumno se lanza hasta ponerse al día: podría estar ya trabajando. */
  const [caughtUp, setCaughtUp] = useState(false);

  /**
   * Aplica un lote de una vez: un solo cambio del aula y un solo repintado del
   * directo, en vez de uno por línea. Un permiso que tu nivel o una regla tuya
   * cubre se aprueba solo y no te pregunta; nunca va al chat del profesor.
   */
  const applyFeed = useCallback(
    (batch: FeedBatch) => {
      const seen = lastSeen.current;
      const fresh = batch.items.filter((i) => seen?.run !== batch.run || i.seq > seen.seq);
      const last = fresh.at(-1);
      if (!last) return;
      lastSeen.current = { run: batch.run, seq: last.seq };
      const approved: Record<number, string> = {};
      for (const item of fresh) {
        if (item.type !== 'permiso') continue;
        const why = autoDecision(policy.current, item.request);
        if (!why) continue;
        approved[item.seq] = why;
        void bridge?.answerAgent(item.taskId, true).catch(() => undefined);
      }
      send({ type: 'realFeed', now: Date.now(), run: batch.run, items: fresh, approved });
      const events = fresh.flatMap((i) => (i.type === 'evento' ? [i] : []));
      if (events.length === 0) return;
      setLive((all) => {
        const next = { ...all };
        for (const { taskId, event } of events) {
          next[taskId] = [...(next[taskId] ?? []), { id: nextId.current++, event }];
        }
        for (const { taskId } of events) {
          const entries = next[taskId];
          if (entries && entries.length > MAX_LIVE_ENTRIES) {
            next[taskId] = entries.slice(-MAX_LIVE_ENTRIES);
          }
        }
        return next;
      });
    },
    [bridge, send],
  );

  useEffect(() => {
    if (!bridge) return;
    bridge.getRepo().then(setRepo, () => setRepo(null));

    return bridge.onAgentFeed((raw) => {
      const batch = FeedBatchSchema.safeParse(raw);
      if (!batch.success) return;
      const parsed = { run: batch.data.run, items: feedItems(batch.data.items) };
      // Hasta tener el aula cargada y al día, se guarda: si no, se perdería.
      if (caughtUpRef.current) applyFeed(parsed);
      else waiting.current.push(parsed);
    });
  }, [bridge, applyFeed]);

  // Con el aula cargada: primero lo que el proceso principal tenía (por si la ventana
  // se recargó), luego lo que llegó mientras tanto. Los números evitan duplicados.
  useEffect(() => {
    if (!loaded || caughtUpRef.current) return;
    caughtUpRef.current = true;
    if (snapshot) {
      // Sus CLI siguen trabajando: no se vuelven a lanzar.
      for (const id of snapshot.running) {
        const task = state.tasks.find((t) => t.id === id);
        if (task) started.current.set(id, task.resumes);
      }
      applyFeed(snapshot);
    }
    for (const batch of waiting.current) applyFeed(batch);
    waiting.current = [];
    setCaughtUp(true);
  }, [loaded, snapshot, state.tasks, applyFeed]);

  // Cada tarea real en marcha que aún no tiene su CLI, lo pone a trabajar. Solo una vez:
  // una tarea sale de «lanzadas» cuando el estado ya dice que no está en marcha, no
  // cuando llega el aviso de fin (podría colarse un repintado antiguo y relanzarla).
  useEffect(() => {
    if (!bridge || !loaded || !levelsLoaded || !caughtUp) return;
    // Una tarea sale de «lanzadas» cuando deja de estar en marcha o cuando su CLI se
    // ha parado a pedir permiso: al aprobarlo, vuelve a lanzarse siguiendo su sesión.
    for (const [id, turn] of started.current) {
      const task = state.tasks.find((t) => t.id === id);
      // En vivo su CLI sigue trabajando: no sale de «lanzadas».
      const stopped = task?.permission?.state === 'pendiente' && !task.permission.live;
      // Un permiso aprobado (por ti, por tu nivel o por una regla): sigue en otra vuelta.
      const resumed = task !== undefined && task.resumes !== turn;
      if (task?.status !== 'en_marcha' || stopped || resumed) {
        started.current.delete(id);
      }
    }
    for (const task of state.tasks) {
      if (task.status !== 'en_marcha' || started.current.has(task.id)) continue;
      if (task.permission?.state === 'pendiente') continue;
      // Se cortó al cerrar la app: espera a que pulses «Reanudar».
      if (task.interruption === 'esperando') continue;
      // El profesor no ocupa pupitre: sus tareas no tienen alumno.
      const agent = state.agents.find((a) => a.id === task.agentId);
      if ((!agent && !task.teacher) || !task.branch || !isRealProvider(task.providerId)) continue;
      started.current.set(task.id, task.resumes);
      bridge
        .startAgent({
          taskId: task.id,
          providerId: task.providerId,
          branch: task.branch,
          prompt: buildPrompt(task),
          // Su nivel, traducido por tu tabla. Al seguir una sesión, lo mismo que al lanzarla.
          ...launchPlan(task, levels, task.providerId),
          tokenLimit: BUDGET_TOKENS[task.budget],
          // Al aprobar el plan, la petición que sigue ya va con la puerta abierta.
          gate:
            task.gate === 'cerrada' &&
            !(
              task.permission?.tool === GATE_TOOL &&
              task.permission.state === 'aprobado' &&
              !task.permission.instruction
            ),
          baseBranches: approvedBases(state.tasks, task),
          teacher: Boolean(task.teacher),
          notes: isLongTask(task) ? taskNotes(task) : null,
          resume:
            task.interruption === 'reanudando' && task.sessionId
              ? {
                  // La app se cerró a mitad: sigue su misma sesión en su carpeta.
                  sessionId: task.sessionId,
                  permission: null,
                  instruction: null,
                  feedback: null,
                  restart: true,
                }
              : task.permission?.state === 'aprobado' && task.sessionId
                ? {
                    sessionId: task.sessionId,
                    permission: {
                      tool: task.permission.tool,
                      command: task.permission.command,
                      reason: task.permission.reason,
                      what: task.permission.what,
                    },
                    instruction: task.permission.instruction,
                    feedback: null,
                    restart: false,
                  }
                : task.changesRequested && task.sessionId
                  ? {
                      // Pediste cambios al revisar: sigue su misma sesión en su carpeta.
                      sessionId: task.sessionId,
                      permission: null,
                      instruction: null,
                      feedback: task.changesRequested,
                      restart: false,
                    }
                  : null,
        })
        .catch((error: unknown) => {
          send({
            type: 'realFinished',
            now: Date.now(),
            taskId: task.id,
            result: { ok: false, summary: null, error: String(error), usage: null, files: [] },
          });
        });
    }
  }, [bridge, loaded, levels, levelsLoaded, caughtUp, state, send]);

  // Los archivos del repositorio: al elegirlo y cada vez que termina o se aprueba una tarea.
  const finished = state.tasks.filter((t) => t.agentId !== null && t.status !== 'en_marcha').length;
  useEffect(() => {
    if (!bridge || !repo) return;
    let live = true;
    bridge.repoFiles().then(
      (list) => {
        const parsed = RepoFilesSchema.safeParse(list);
        if (live) setFileList(parsed.success ? { repo, ...parsed.data } : null);
      },
      () => live && setFileList(null),
    );
    return () => {
      live = false;
    };
  }, [bridge, repo, finished, filesVersion]);

  /** Lee un archivo para la columna central; lo que vuelve se valida otra vez. */
  const readFile = useCallback(
    async (source: FileSource): Promise<FileReadResult> => {
      if (!bridge) return { kind: 'no_editable', reason: 'Solo en la app de escritorio.' };
      try {
        const parsed = FileReadResultSchema.safeParse(await bridge.readFile(source));
        return parsed.success
          ? parsed.data
          : {
              kind: 'no_editable',
              reason: 'No he entendido la respuesta al leerlo.',
              missing: false,
            };
      } catch (error) {
        return { kind: 'no_editable', reason: ipcError(error) };
      }
    },
    [bridge],
  );

  const writeFile = useCallback(
    async (request: FileWriteRequest): Promise<FileWriteResult> => {
      if (!bridge) return { ok: false, error: 'Solo en la app de escritorio.' };
      try {
        const parsed = FileWriteResultSchema.safeParse(await bridge.writeFile(request));
        if (!parsed.success)
          return { ok: false, error: 'No he entendido la respuesta al guardar.' };
        if (parsed.data.ok) setFilesVersion((v) => v + 1);
        return parsed.data;
      } catch (error) {
        return { ok: false, error: ipcError(error) };
      }
    },
    [bridge],
  );

  /** Tus editores de código instalados y el elegido (solo en la app). */
  const [editors, setEditors] = useState<EditorList | null>(null);
  /** Un archivo que espera a que elijas editor (la primera vez). */
  const [editorAsk, setEditorAsk] = useState<{ path: string; editors: string[] } | null>(null);

  const refreshEditors = useCallback(() => {
    bridge?.getEditors().then(
      (raw) => setEditors(EditorListSchema.parse(raw)),
      () => setEditors(null),
    );
  }, [bridge]);
  useEffect(refreshEditors, [refreshEditors]);

  const openFile = useCallback(
    (path: string) =>
      void bridge
        ?.openFile(path)
        .then((raw) => {
          const result = OpenFileResultSchema.safeParse(raw);
          const choose = result.success ? result.data?.chooseEditor : null;
          if (choose?.length) setEditorAsk({ path, editors: choose });
        })
        .catch(() => undefined),
    [bridge],
  );

  /** Guarda tu editor y, si había un archivo esperando, lo abre con él. */
  const chooseEditor = useCallback(
    async (app: string | null) => {
      const waiting = editorAsk;
      setEditorAsk(null);
      if (!bridge || !app) return;
      try {
        await bridge.setEditor(app);
      } catch {
        return;
      }
      refreshEditors();
      if (waiting) openFile(waiting.path);
    },
    [bridge, editorAsk, openFile, refreshEditors],
  );

  /** Elige proyecto; si ya había uno, guarda su aula y devuelve la del nuevo. */
  const chooseRepo = useCallback(
    async (current?: ClassroomState, mode?: 'trasladar' | 'nueva', hire?: TeacherConfig) => {
      if (!bridge) return null;
      const picked = await bridge.chooseRepo(current, mode, hire);
      setApprovals([]);
      setTaskErrors({});
      setRepo(picked.path);
      setRepoError(picked.error);
      return picked;
    },
    [bridge],
  );

  /** Clona un repositorio de GitHub en la carpeta que elijas y entra en él. */
  const cloneRepo = useCallback(
    async (source: string, current?: ClassroomState) => {
      if (!bridge) return null;
      const picked = await bridge.cloneRepo(source, current);
      setApprovals([]);
      setTaskErrors({});
      setRepo(picked.path);
      setRepoError(picked.error);
      return picked;
    },
    [bridge],
  );

  /** Pasa a otra aula que ya tiene profesor, sin selector de carpetas. */
  const openClassroom = useCallback(
    async (path: string, current: ClassroomState) => {
      if (!bridge) return null;
      const picked = await bridge.openClassroom(path, current);
      setApprovals([]);
      setTaskErrors({});
      setRepo(picked.path);
      setRepoError(picked.error);
      return picked;
    },
    [bridge],
  );

  const stop = useCallback((taskId: string) => void bridge?.stopAgent(taskId), [bridge]);

  /** Tu respuesta a un permiso en vivo: le llega al alumno, que sigue trabajando. */
  const answerLive = useCallback(
    (taskId: string, allow: boolean, instruction?: string) =>
      void bridge?.answerAgent(taskId, allow, instruction).catch(() => undefined),
    [bridge],
  );

  const patch = useCallback(
    async (
      taskId: string,
      options?: {
        project: string;
        sha: string;
        base: 'original' | 'current' | 'previous';
        index: number;
      },
    ) => (bridge ? bridge.taskPatch(taskId, options) : ''),
    [bridge],
  );

  /** Confirma en git los cambios de una tarea real. Devuelve si salió bien. */
  const confirm = useCallback(
    async (taskId: string, message: string, sha: string | null) => {
      if (!bridge || !repo) return false;
      const result = await bridge.confirmTask(taskId, message, repo, sha);
      if ((await bridge.getRepo()) !== repo) return false;
      if (result.ok) {
        const approval = ApprovalSchema.safeParse({ taskId, ...result });
        if (approval.success) {
          setApprovals((all) =>
            [approval.data, ...all.filter((a) => a.taskId !== taskId)].slice(0, 5),
          );
        }
      }
      setTaskErrors((all) => {
        const rest = Object.fromEntries(Object.entries(all).filter(([id]) => id !== taskId));
        return result.ok ? rest : { ...rest, [taskId]: result.error ?? 'No se pudo confirmar.' };
      });
      return result.ok ? ApprovalSchema.safeParse({ taskId, ...result }).data : undefined;
    },
    [bridge, repo],
  );

  /**
   * Devuelve la carpeta de una tarea en revisión a un punto de control. Dice
   * sus cambios de ahora y la foto de antes, o null si no se pudo.
   */
  const restore = useCallback(
    async (taskId: string, branch: string, sha: string) => {
      if (!bridge || !repo) return null;
      const result = await bridge.restoreCheckpoint(taskId, branch, sha, repo);
      if ((await bridge.getRepo()) !== repo) return null;
      setTaskErrors((all) => {
        const rest = Object.fromEntries(Object.entries(all).filter(([id]) => id !== taskId));
        return result.ok ? rest : { ...rest, [taskId]: result.error };
      });
      return result.ok ? result : null;
    },
    [bridge, repo],
  );

  return {
    available: bridge !== undefined,

    restore,
    repo,
    repoError,
    chooseRepo,
    cloneRepo,
    openClassroom,
    repoFiles,
    openFile,
    levels,
    saveLevels,
    editors,
    editorAsk,
    chooseEditor,
    readFile,
    writeFile,
    clis,
    clisKnown,
    refreshClis,
    live,
    taskErrors,
    stop,
    answerLive,
    patch,
    confirm,
    approvals,
    dismissApproval: (taskId: string) =>
      setApprovals((all) => all.filter((a) => a.taskId !== taskId)),
  };
}

export type RealAgents = ReturnType<typeof useRealAgents>;

/**
 * Modelo y esfuerzo con los que se lanza una tarea: los de su nivel según tu
 * tabla. Si sigue una sesión ya empezada (permiso, cambios, reanudar), los
 * mismos que usó al empezar aunque hayas cambiado la tabla.
 */
export function launchPlan(
  task: Pick<Task, 'plan' | 'budget' | 'sessionId'> & Partial<Pick<Task, 'teacher'>>,
  table: LevelTable,
  provider: RealProvider,
): LevelPlan {
  if (task.sessionId !== null && task.plan) return task.plan;
  // El profesor trabaja con lo suyo, no con la tabla de los alumnos.
  if (task.teacher) {
    const model = ModelNameSchema.safeParse(task.teacher.model);
    return { model: model.success ? model.data : null, effort: task.teacher.effort };
  }
  return resolveLevel(table, provider, task.budget);
}
