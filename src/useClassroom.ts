import { desktopEventOn, desktopEvents, quietSettings, quietAt } from './core/quiet';
import { prefStore } from './prefs';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createClassroom } from './core/classroom';
import { interruptRealTasks, reducer } from './core/engine';
import { answerLocally } from './core/localCommands';
import { ClassroomStateSchema, type ClassroomState } from './core/types';
import {
  FeedSnapshotSchema,
  feedItems,
  onWindows,
  signedOutClis,
  type CliStatus,
  type FeedSnapshot,
  type RealProvider,
} from './core/live';
import type { PermissionLevel } from './core/policy';
import type { ReviewComment } from './core/review';
import { desktopBridge } from './desktop';
import { useRealAgents } from './useRealAgents';
import { emptyClassroom, isLocalCommand, teacherTitle, transferBlocker } from './core/teacherBrain';
import { useTeacher, type TeacherLine } from './useTeacher';
import { useLimits } from './useLimits';
import { LimitsSnapshotSchema, NO_LIMITS, type LimitsSnapshot } from './core/limits';
import {
  parseEffort as parseEffortWord,
  parseSlash,
  pickModel,
  type SlashCommand,
} from './core/slashCommands';
import {
  CLI_LABEL,
  slashHelp,
  slashMemory,
  slashModelList,
  slashSkills,
  slashStatus,
  slashUsage,
} from './core/slashReplies';
import { SkillListSchema } from './core/skills';
import type { TeacherConfig } from './core/teacherBrain';
import type { AlertRequest } from './core/alerts';
import { activeNotices, isPending, type Notice } from './core/notices';
import { language, t } from './i18n';
import { busyTasks, ClassroomInfoSchema, projectName, type ClassroomInfo } from './core/classrooms';
import type { RepoChoice } from '../electron/ipc';
import {
  ChatSessionSchema,
  SessionSummarySchema,
  toSession,
  type ChatSession,
  type SessionSummary,
} from './core/history';

/** Cada cuánto avanza el reloj de la clase. */
export const TICK_MS = 1000;

/** Máximo de mensajes que guarda el chat. */
export const MAX_CHAT_MESSAGES = 200;

export interface ChatMessage {
  id: number;
  /** «avisos»: tarjetas de los alumnos que pinta la app, sin pasar por el modelo. */
  from: 'tu' | 'profesor' | 'avisos';
  text: string;
  at: number;
  /** El profesor real contesta en markdown. */
  markdown?: boolean;
  /** Con qué modelo pensó y cuánto gastó. */
  meta?: string;
  /** Los avisos de esta tarjeta: varios a la vez van juntos en una. */
  notices?: Notice[];
}

/** Tiempo que espera el chat tras un mensaje antes de guardarse en el historial. */
export const HISTORY_SAVE_DELAY_MS = 1000;

const newConversationId = () => crypto.randomUUID();

/** Tiempo que espera tras un cambio antes de guardarlo en la app de escritorio. */
export const SAVE_DELAY_MS = 400;

type HookAction =
  | Parameters<typeof reducer>[1]
  | { type: 'load'; now: number; state: ClassroomState; alive?: ReadonlySet<string> }
  | { type: 'limits'; limits: LimitsSnapshot }
  | { type: 'signedOut'; signedOut: RealProvider[] };

/**
 * El aula y, sin guardarse con ella, los límites y los CLI sin sesión de
 * ahora: el motor los mira al repartir.
 */
interface Hook {
  state: ClassroomState;
  limits: LimitsSnapshot;
  signedOut: RealProvider[];
}

function hookReducer(hook: Hook, action: HookAction): Hook {
  if (action.type === 'limits') return { ...hook, limits: action.limits };
  if (action.type === 'signedOut') return { ...hook, signedOut: action.signedOut };
  if (action.type === 'load')
    return { ...hook, state: interruptRealTasks(action.state, action.now, action.alive) };
  return { ...hook, state: reducer(hook.state, action, hook.limits, hook.signedOut) };
}

function welcome(now: number): ChatMessage[] {
  return [
    {
      id: 1,
      from: 'profesor',
      text: t.teacherLines.welcome,
      at: now,
    },
  ];
}

/**
 * Une el motor puro con React: guarda el estado, avanza el reloj y ofrece las
 * acciones del profesor y su chat a los componentes.
 */
export function useClassroom() {
  const [{ state }, send] = useReducer(hookReducer, undefined, () => ({
    state: createClassroom(),
    limits: NO_LIMITS,
    signedOut: [],
  }));
  const [paused, setPaused] = useState(false);
  const [chat, setChat] = useState<ChatMessage[]>(() => welcome(Date.now()));
  const takeLimits = useCallback(
    (found: LimitsSnapshot) => send({ type: 'limits', limits: found }),
    [],
  );
  const limits = useLimits(takeLimits);

  // El aula se recupera de SQLite al abrir y se guarda tras cada cambio. Sin la
  // app de escritorio no hay puente: la ventana solo enseña cómo abrirla.
  const [loaded, setLoaded] = useState(() => desktopBridge() === undefined);
  /** Lo que el proceso principal tenía de los alumnos al abrir (o recargar) la ventana. */
  const [snapshot, setSnapshot] = useState<FeedSnapshot | null>(null);
  useEffect(() => {
    const bridge = desktopBridge();
    if (!bridge) return;
    // Los límites, antes de repartir nada: si no, al abrir se colaría una tarea.
    Promise.all([
      bridge.loadClassroom(),
      bridge.agentSnapshot().catch(() => null),
      bridge.getLimits().catch(() => null),
    ])
      .then(([saved, rawSnapshot, rawLimits]) => {
        const known = LimitsSnapshotSchema.safeParse(rawLimits);
        if (known.success) send({ type: 'limits', limits: known.data });
        const found = FeedSnapshotSchema.safeParse(rawSnapshot);
        const current = found.success
          ? { ...found.data, items: feedItems(found.data.items) }
          : null;
        // Si solo se recargó la ventana, sus CLI siguen trabajando (o acaban de
        // terminar): esas tareas no se dan por cortadas.
        const alive = new Set([
          ...(current?.running ?? []),
          ...(current?.items ?? []).filter((i) => i.type === 'fin').map((i) => i.taskId),
        ]);
        // null es un aula nueva. Cualquier otra cosa que no valga es un fallo.
        if (saved !== null && saved !== undefined) {
          const state = ClassroomStateSchema.parse(saved);
          send({ type: 'load', now: Date.now(), state, alive });
        }
        setSnapshot(current);
        setLoaded(true);
      })
      .catch((error: unknown) => {
        // Sin `loaded` no se guarda nada: así un aula vacía no pisa la tuya.
        console.error('No se pudo recuperar el aula', error);
        setChat([{ id: 1, from: 'profesor', at: Date.now(), text: t.teacherLines.loadFailed }]);
      });
  }, []);

  // Se guarda poco después de cada cambio, y como mucho cada SAVE_DELAY_MS: con
  // alumnos trabajando sin parar, esperar a que haya calma sería no guardar nunca.
  const lastLifecycle = useRef('');
  const latest = useRef(state);
  const saveTimer = useRef<number | null>(null);
  useEffect(() => {
    latest.current = state;
    const bridge = desktopBridge();
    if (!bridge || !loaded) return;
    const lifecycle = state.tasks
      .map((x) =>
        [x.id, x.status, x.trashFrom, x.restoredTo, x.permission?.state, x.attempts].join('/'),
      )
      .join('|');
    if (lifecycle !== lastLifecycle.current) {
      lastLifecycle.current = lifecycle;
      if (saveTimer.current !== null) {
        window.clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
      void bridge
        .saveClassroom(state, alertRequest())
        .catch((error: unknown) => console.error(error));
      return;
    }
    if (saveTimer.current !== null) return;
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null;
      bridge.saveClassroom(latest.current, alertRequest()).catch((error: unknown) => {
        console.error('No se pudo guardar el aula', error);
      });
    }, SAVE_DELAY_MS);
  }, [state, loaded]);
  // Al cerrar la ventana no se queda nada sin guardar.
  useEffect(
    () => () => {
      if (saveTimer.current === null) return;
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
      void desktopBridge()
        ?.saveClassroom(latest.current)
        .catch(() => undefined);
    },
    [],
  );

  const activateIdea = useCallback(
    (taskId: string, providerId?: string) =>
      send({ type: 'activateIdea', now: Date.now(), taskId, providerId }),
    [],
  );
  const takeClis = useCallback(
    (clis: CliStatus | null) => send({ type: 'signedOut', signedOut: signedOutClis(clis) }),
    [],
  );
  const real = useRealAgents(state, send, loaded, snapshot, takeClis);

  // El reloj reparte: espera a saber si cada CLI tiene sesión, o al abrir se colaría una tarea.
  const { clisKnown } = real;
  useEffect(() => {
    if (paused || !loaded || !clisKnown) return;
    const timer = window.setInterval(() => send({ type: 'tick', now: Date.now() }), TICK_MS);
    return () => window.clearInterval(timer);
  }, [paused, loaded, clisKnown]);

  /** Añade mensajes al chat, sin pasar del máximo. */
  const say = useCallback((lines: TeacherLine[]) => {
    const now = Date.now();
    setChat((current) => {
      let lastId = current.at(-1)?.id ?? 0;
      const added = lines.map((line) => ({ ...line, id: ++lastId, at: now }));
      return [...current, ...added].slice(-MAX_CHAT_MESSAGES);
    });
  }, []);
  // El historial: la conversación actual se guarda poco después de cada mensaje,
  // con su id. Empezar otra (o cambiar de profesor) le da un id nuevo.
  const conversationId = useRef<string>(newConversationId());
  const latestChat = useRef(chat);
  const historyTimer = useRef<number | null>(null);
  /** Guarda ya lo pendiente; hay que hacerlo antes de cambiar de proyecto. */
  const flushConversation = useCallback(async () => {
    if (historyTimer.current !== null) window.clearTimeout(historyTimer.current);
    historyTimer.current = null;
    const session = toSession(conversationId.current, latestChat.current);
    if (!session) return;
    await desktopBridge()
      ?.saveConversation(session)
      .catch((error: unknown) => console.error('No se pudo guardar la conversación', error));
  }, []);
  useEffect(() => {
    latestChat.current = chat;
    if (!desktopBridge() || !real.repo) return;
    if (historyTimer.current !== null) window.clearTimeout(historyTimer.current);
    historyTimer.current = window.setTimeout(() => void flushConversation(), HISTORY_SAVE_DELAY_MS);
  }, [chat, real.repo, flushConversation]);
  useEffect(() => () => void flushConversation(), [flushConversation]);

  /** Sigue en la última conversación del proyecto, si no has escrito nada aún. */
  const restoreLatest = useCallback(async () => {
    const bridge = desktopBridge();
    if (!bridge || latestChat.current.some((m) => m.from === 'tu')) return;
    const list = SessionSummarySchema.array().safeParse(await bridge.listConversations());
    const last = list.success ? list.data[0] : undefined;
    if (!last) return;
    const found = ChatSessionSchema.safeParse(await bridge.getConversation(last.id));
    // Si mientras tanto ya has escrito algo, no se pisa.
    if (!found.success || latestChat.current.some((m) => m.from === 'tu')) return;
    conversationId.current = found.data.id;
    setChat(
      found.data.lines.map(({ from, text, at, markdown, meta }, i) => ({
        id: i + 1,
        from,
        text,
        at,
        ...(markdown ? { markdown } : {}),
        ...(meta ? { meta } : {}),
      })),
    );
  }, []);

  // Al abrir la app con un proyecto, sigue en su última conversación.
  const restored = useRef(false);
  useEffect(() => {
    if (!loaded || !real.repo || restored.current) return;
    restored.current = true;
    restoreLatest().catch((error: unknown) =>
      console.error('No se pudo recuperar la conversación', error),
    );
  }, [loaded, real.repo, restoreLatest]);

  /** Avisos que ya tienen su tarjeta en el chat: ninguno sale dos veces. */
  const noticed = useRef(new Set<string>());
  const restartChat = useCallback(
    (lines: TeacherLine[]) => {
      const now = Date.now();
      void flushConversation();
      conversationId.current = newConversationId();
      noticed.current.clear();
      setChat(lines.map((line, i) => ({ ...line, id: i + 1, at: now })));
    },
    [flushConversation],
  );

  // Los avisos nuevos de los alumnos entran en el chat del profesor como una tarjeta.
  // Si la última tarjeta aún tiene algo sin responder y no habéis hablado después,
  // se suman a ella: así el chat no se llena de avisos y la conversación no se pierde.
  useEffect(() => {
    if (!loaded) return;
    const fresh = activeNotices(state).filter((n) => !noticed.current.has(n.key));
    if (fresh.length === 0) return;
    for (const notice of fresh) noticed.current.add(notice.key);
    const now = Date.now();
    setChat((current) => {
      const last = current.at(-1);
      if (last?.from === 'avisos' && last.notices?.some((n) => isPending(state, n))) {
        const merged = { ...last, notices: [...(last.notices ?? []), ...fresh], at: now };
        return [...current.slice(0, -1), merged];
      }
      const id = (last?.id ?? 0) + 1;
      const card: ChatMessage = { id, from: 'avisos', text: '', at: now, notices: fresh };
      return [...current, card].slice(-MAX_CHAT_MESSAGES);
    });
  }, [state, loaded]);
  const teacher = useTeacher(state, send, real.repo, say, restartChat, onWindows(real.clis));
  /** Por qué no se ha podido trasladar al profesor, para enseñarlo en su recuadro. */
  const [transferError, setTransferError] = useState<string | null>(null);

  // Las aulas de la barra lateral: se releen al cambiar de proyecto o de profesor.
  const [classrooms, setClassrooms] = useState<ClassroomInfo[]>([]);
  const refreshClassrooms = useCallback(() => {
    const bridge = desktopBridge();
    if (!bridge) return;
    bridge.listClassrooms().then(
      (raw) => {
        const parsed = ClassroomInfoSchema.array().safeParse(raw);
        if (!parsed.success) return;
        setClassrooms(parsed.data);
        // Un aula de vacaciones se abre en pausa.
        if (parsed.data.some((c) => c.current && c.vacation)) setPaused(true);
      },
      (error: unknown) => console.error('No se pudieron leer las aulas', error),
    );
  }, []);
  useEffect(refreshClassrooms, [refreshClassrooms, real.repo, teacher.config]);

  /** Trae el aula que ha devuelto el cambio de proyecto y empieza su chat. */
  const arrive = useCallback(
    async (picked: RepoChoice | null, leaving: string | null, kind: 'trasladar' | 'otra') => {
      if (!picked || !leaving || picked.path === leaving || !picked.path) return;
      const saved = ClassroomStateSchema.safeParse(picked.state);
      send({
        type: 'load',
        now: Date.now(),
        state: saved.success ? saved.data : emptyClassroom(state),
      });
      teacher.forget();
      setPaused(classrooms.some((x) => x.path === picked.path && x.vacation));
      const name = projectName(picked.path);
      const who = teacher.config ? teacherTitle(teacher.config) : t.teacherLines.someTeacher;
      restartChat([
        {
          from: 'profesor',
          text:
            kind === 'otra'
              ? t.teacherLines.otherClassroom(name)
              : picked.teacherMoved
                ? t.teacherLines.movedWithTeacher(name, who)
                : t.teacherLines.moved(name, saved.success),
        },
      ]);
      if (kind === 'otra') await restoreLatest();
    },
    [state, teacher, restartChat, restoreLatest, classrooms],
  );

  /** Si hay alumnos trabajando, no se puede dejar esta aula: lo dice en su recuadro. */
  const blockedByWork = useCallback(() => {
    if (!canLeaveFiles()) return true;
    const busy = busyTasks(state);
    setTransferError(busy.length > 0 ? t.teacherLines.busyClassroom(busy) : null);
    return busy.length > 0;
  }, [state]);

  /**
   * Elegir proyecto, o trasladar al profesor a otro: el aula que se deja se
   * guarda con su proyecto y se trae la del nuevo; el chat empieza de nuevo.
   */
  const transferTeacher = useCallback(async () => {
    const leaving = real.repo;
    if (leaving) {
      if (!canLeaveFiles()) return;
      const blocker = transferBlocker(state);
      setTransferError(blocker);
      if (blocker) return;
    }
    // La conversación se guarda en el proyecto que se deja, no en el nuevo.
    await flushConversation();
    await arrive(await real.chooseRepo(leaving ? state : undefined), leaving, 'trasladar');
  }, [real, state, flushConversation, arrive]);

  /** Lo mismo, pero con un repositorio de GitHub que se clona primero. */
  const cloneProject = useCallback(
    async (source: string) => {
      const leaving = real.repo;
      if (leaving) {
        if (!canLeaveFiles()) return;
        const blocker = transferBlocker(state);
        setTransferError(blocker);
        if (blocker) return;
      }
      await flushConversation();
      await arrive(await real.cloneRepo(source, leaving ? state : undefined), leaving, 'trasladar');
    },
    [real, state, flushConversation, arrive],
  );

  /** Pasar a otra aula de la barra lateral. */
  const openClassroom = useCallback(
    async (path: string) => {
      const leaving = real.repo;
      if (!leaving || path === leaving || blockedByWork()) return;
      await flushConversation();
      await arrive(await real.openClassroom(path, state), leaving, 'otra');
    },
    [real, state, blockedByWork, flushConversation, arrive],
  );

  /**
   * Contratar a otro profesor: ya elegido el animal y su IA, ahora se elige su
   * proyecto. Se va allí con un aula nueva; si ese proyecto ya tenía profesor,
   * te quedas con el que había.
   */
  const hireTeacher = useCallback(
    async (config: TeacherConfig) => {
      const leaving = real.repo;
      if (!leaving || blockedByWork()) return false;
      await flushConversation();
      const picked = await real.chooseRepo(state, 'nueva', config);
      if (!picked?.path || picked.path === leaving) return false;
      await arrive(picked, leaving, 'otra');
      const name = projectName(picked.path);
      restartChat([
        {
          from: 'profesor',
          text: picked.hired
            ? t.teacherLines.hired(teacherTitle(config))
            : t.teacherLines.alreadyHasTeacher(name),
        },
      ]);
      return true;
    },
    [real, state, blockedByWork, flushConversation, arrive, restartChat],
  );

  /** De vacaciones, el aula se queda en pausa (también al volver a abrirla). */
  const setVacation = useCallback(
    (on: boolean) => {
      setPaused(on);
      void desktopBridge()?.setVacation(on).then(refreshClassrooms);
    },
    [refreshClassrooms],
  );

  /**
   * Jubilar al profesor: lo confirma un diálogo del sistema. Con alumnos
   * trabajando no se puede: antes hay que pararlos.
   */
  const retireTeacher = useCallback(async () => {
    const bridge = desktopBridge();
    if (!bridge || blockedByWork()) return;
    if (!(await bridge.retireTeacher())) return;
    send({ type: 'load', now: Date.now(), state: emptyClassroom(state) });
    teacher.retired();
    setPaused(false);
    restartChat([{ from: 'profesor', text: t.teacherLines.retired }]);
    refreshClassrooms();
  }, [state, teacher, blockedByWork, restartChat, refreshClassrooms]);

  /** Empieza otra conversación; la de ahora queda en el historial. */
  const newConversation = useCallback(() => {
    teacher.forget();
    restartChat([{ from: 'profesor', text: t.teacherLines.welcome }]);
  }, [teacher, restartChat]);

  const history = useMemo(
    () => ({
      async list(): Promise<SessionSummary[]> {
        const parsed = SessionSummarySchema.array().safeParse(
          await desktopBridge()?.listConversations(),
        );
        // La actual no sale en la lista: ya la tienes delante.
        return parsed.success ? parsed.data.filter((s) => s.id !== conversationId.current) : [];
      },
      async open(id: string): Promise<ChatSession | null> {
        const parsed = ChatSessionSchema.safeParse(await desktopBridge()?.getConversation(id));
        return parsed.success ? parsed.data : null;
      },
      startNew: newConversation,
    }),
    [newConversation],
  );

  /** Aprobar una tarea real es confirmar sus cambios en su rama; si git falla, no se aprueba. */
  const approve = useCallback(
    (taskId: string) => {
      const task = state.tasks.find((t) => t.id === taskId);
      if (!task) return;
      // Un informe sin cambios no tiene nada que confirmar en git.
      if (task.changes.length === 0) {
        send({ type: 'approve', now: Date.now(), taskId });
        return;
      }
      void real
        .confirm(
          taskId,
          `${task.id}: ${task.title}`,
          task.restoredTo ?? task.checkpoints.at(-1)?.sha ?? null,
        )
        .then((ok) => {
          if (ok) send({ type: 'approve', now: Date.now(), taskId, approval: ok });
        });
    },
    [state.tasks, real],
  );
  /** Reintenta una tarea que no salió con una condición nueva («usa valibot en vez de zod»). */
  const retryWith = useCallback(
    (taskId: string, condition: string) =>
      send({ type: 'retryWith', now: Date.now(), taskId, condition }),
    [],
  );
  const [trashId, discard] = useState<string | null>(null);
  const trashAction = async (taskId: string, type: 'discard' | 'recover' | 'purge') => {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    if (type !== 'discard' && task.branch) {
      const result = await desktopBridge()?.discardTask(taskId, task.branch, real.repo, type);
      if (!result?.ok) throw new Error(result?.error ?? taskId);
    }
    send({ type, taskId, now: Date.now() });
    discard(null);
  };
  /** Tras cerrarse la app a mitad: que siga su sesión donde la dejó. */
  const resumeInterrupted = useCallback(
    (taskId: string) => send({ type: 'resumeInterrupted', now: Date.now(), taskId }),
    [],
  );
  /** Que empiece ya, aunque su IA esté al límite de uso o sin sesión. */
  const ignoreLimit = useCallback(
    (taskId: string) => send({ type: 'ignoreLimit', now: Date.now(), taskId }),
    [],
  );
  /** No reanudarla: vuelve a ideas con su carpeta. */
  const abandonInterrupted = useCallback(
    (taskId: string) => send({ type: 'abandonInterrupted', now: Date.now(), taskId }),
    [],
  );
  /** «Pedir cambios» al revisar: vuelve al mismo alumno, en su carpeta y su sesión. */
  const requestChanges = useCallback(
    (taskId: string, feedback: string) =>
      send({ type: 'requestChanges', now: Date.now(), taskId, feedback }),
    [],
  );
  /** Automatizaciones: pausar o reanudar, apuntar su tarea ya y borrarlas. */
  const toggleAutomation = useCallback(
    (automationId: string, enabled: boolean) =>
      send({ type: 'toggleAutomation', now: Date.now(), automationId, enabled }),
    [],
  );
  const runAutomation = useCallback(
    (automationId: string) => send({ type: 'runAutomation', now: Date.now(), automationId }),
    [],
  );
  const deleteAutomation = useCallback(
    (automationId: string) => send({ type: 'deleteAutomation', now: Date.now(), automationId }),
    [],
  );
  /** Un comentario tuyo en una línea del diff: viaja con «Pedir cambios». */
  const addReviewComment = useCallback(
    (taskId: string, comment: Omit<ReviewComment, 'id'>) =>
      send({
        type: 'addReviewComment',
        now: Date.now(),
        taskId,
        comment: {
          ...comment,
          id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        },
      }),
    [],
  );
  const removeReviewComment = useCallback(
    (taskId: string, commentId: string) =>
      send({ type: 'removeReviewComment', now: Date.now(), taskId, commentId }),
    [],
  );
  /** Vuelve la carpeta de una entrega a un punto de control. Nada se pierde: lo de antes queda como otro. */
  const restoreCheckpoint = useCallback(
    async (taskId: string, sha: string) => {
      const task = state.tasks.find((t) => t.id === taskId);
      if (!task?.branch) return;
      const done = await real.restore(taskId, task.branch, sha);
      if (done) {
        send({
          type: 'checkpointRestored',
          now: Date.now(),
          taskId,
          sha,
          changes: done.changes,
          saved: done.saved,
        });
      }
    },
    [state.tasks, real],
  );
  /** Tu respuesta a un alumno real que se ha parado a pedir permiso. */
  const answerPermission = useCallback(
    (taskId: string, allow: boolean, instruction?: string) => {
      // En vivo el alumno espera la respuesta en ese momento: se le manda ya.
      if (state.tasks.find((t) => t.id === taskId)?.permission?.live) {
        real.answerLive(taskId, allow, instruction);
      }
      send({ type: 'answerPermission', now: Date.now(), taskId, allow, instruction });
    },
    [state.tasks, real],
  );
  /** Tu nivel de permisos y las reglas que te propone la app (src/core/policy.ts). */
  const policy = useMemo<PolicyHandlers>(
    () => ({
      setLevel: (level) => send({ type: 'setPermissionLevel', now: Date.now(), level }),
      accept: (key) => send({ type: 'acceptRule', now: Date.now(), key }),
      dismiss: (key) => send({ type: 'dismissRule', now: Date.now(), key }),
      remove: (key) => send({ type: 'removeRule', now: Date.now(), key }),
    }),
    [],
  );
  /** Quita de la pizarra tareas terminadas (siguen en el historial). */
  const archive = useCallback(
    (taskIds: string[]) => send({ type: 'archive', now: Date.now(), taskIds }),
    [],
  );
  /** Qué animales salen como alumnos de una IA y en qué orden (solo estético). */
  const setStudentOrder = useCallback(
    (providerId: string, order: string[]) =>
      send({ type: 'setStudentOrder', now: Date.now(), providerId, order }),
    [],
  );
  /**
   * Manda un mensaje al profesor. Lo que el código sabe hacer (resúmenes,
   * aprobar o activar) no gasta tokens; la ficha se confirma o se cancela sin
   * preguntar al modelo. Lo demás va al profesor real, y la orden en que
   * termine la vuelve a validar el motor. Los avisos de los alumnos los pinta
   * la app como tarjetas; al modelo no le llegan.
   */
  /**
   * Los comandos con barra (/clear, /model…): los de la IA del profesor, pero
   * los resuelve la app (core/slashCommands.ts). Ninguno llega al modelo.
   */
  const runSlash = useCallback(
    (text: string, command: SlashCommand, args: string) => {
      const config = teacher.config;
      const reply = (answer: string) =>
        say([
          { from: 'tu', text: text.trim() },
          { from: 'profesor', text: answer, markdown: true },
        ]);
      if (command.action === 'help') return reply(slashHelp(config?.provider ?? 'claude'));
      if (command.action === 'resume')
        return reply(t.slash.descriptions.resume + `: «${t.teacherChat.history}».`);
      if (command.action === 'clear') {
        if (teacher.thinking) void desktopBridge()?.stopTeacher();
        teacher.forget();
        restartChat([{ from: 'profesor', text: t.slash.cleared }]);
        return;
      }
      if (!teacher.available || !config) {
        return reply(real.repo ? t.slash.noTeacher : t.teacherLines.chooseProject);
      }
      const provider = config.provider;
      switch (command.action) {
        case 'compact':
          if (teacher.thinking) return reply(t.slash.busy);
          return reply(teacher.compactNow(args) ? t.slash.compacted : t.slash.nothingToCompact);
        case 'status':
          return reply(
            slashStatus(
              config,
              teacher.inSession(),
              teacher.lastUsage,
              t.teacherSettings.personalities[config.personality ?? 'directo'],
            ),
          );
        case 'usage':
          return reply(slashUsage(provider, limits.snapshot, Date.now()));
        case 'memory':
          return reply(slashMemory(teacher.memory));
        case 'skills': {
          const bridge = desktopBridge();
          if (!bridge) return reply(slashSkills([]));
          void bridge.teacherSkills().then(
            (raw) => {
              const parsed = SkillListSchema.safeParse(raw);
              reply(slashSkills(parsed.success ? parsed.data : []));
            },
            () => reply(slashSkills([])),
          );
          return;
        }
        case 'model': {
          const options = teacher.models[provider];
          if (!args) return reply(slashModelList(config, options));
          if (teacher.thinking) return reply(t.slash.busy);
          const picked = pickModel(args, options);
          if (!picked.model) return reply(t.slash.unknownModel(args.split(/\s+/)[0] ?? args));
          if (picked.unknownEffort) return reply(t.slash.unknownEffort(picked.unknownEffort));
          const effort = picked.effort ?? config.effort;
          teacher.setConfig({ ...config, model: picked.model, effort });
          return reply(t.slash.modelChanged(picked.model, t.slash.effortNames[effort]));
        }
        case 'effort': {
          if (!args) return reply(t.slash.effortNow(t.slash.effortNames[config.effort]));
          if (teacher.thinking) return reply(t.slash.busy);
          const effort = parseEffortWord(args);
          if (!effort) return reply(t.slash.unknownEffort(args));
          teacher.setConfig({ ...config, effort });
          return reply(t.slash.effortChanged(t.slash.effortNames[effort]));
        }
      }
    },
    [teacher, say, restartChat, real.repo, limits.snapshot],
  );

  const sendToTeacher = useCallback(
    (text: string) => {
      const slash = parseSlash(text, teacher.config?.provider ?? 'claude');
      if (slash.kind === 'command') {
        runSlash(text, slash.command, slash.args);
        return;
      }
      if (slash.kind === 'unknown') {
        say([
          { from: 'tu', text: text.trim() },
          {
            from: 'profesor',
            text: t.slash.unknown(slash.name, CLI_LABEL[teacher.config?.provider ?? 'claude']),
          },
        ]);
        return;
      }
      if (isLocalCommand(text)) {
        const answer = answerLocally(state, text);
        say([
          { from: 'tu', text: text.trim() },
          { from: 'profesor', text: answer.reply },
        ]);
        if (answer.command?.type === 'approve') approve(answer.command.taskId);
        if (answer.command?.type === 'activateIdea') activateIdea(answer.command.taskId);
        return;
      }
      if (!teacher.available) {
        say([
          { from: 'tu', text: text.trim() },
          {
            from: 'profesor',
            text: real.repo ? t.teacherLines.noTeacher : t.teacherLines.chooseProject,
          },
        ]);
        return;
      }
      const plain = text.trim().toLowerCase();
      if (teacher.ficha && /^(cancela|cancelar|olvídalo|olvidalo|déjalo|dejalo)\b/.test(plain)) {
        teacher.cancel();
        return;
      }
      if (teacher.ready && /^(sí|si|vale|ok|adelante|apúntala|apuntala)\b/.test(plain)) {
        say([{ from: 'tu', text: text.trim() }]);
        teacher.confirm();
        return;
      }
      if (!teacher.thinking) void teacher.ask(text);
    },
    [state, teacher, say, approve, activateIdea, real.repo, runSlash],
  );

  return {
    state,
    limits,
    paused,
    setPaused,
    chat,
    history,
    teacher,
    transferTeacher,
    cloneProject,
    transferError,
    classrooms,
    openClassroom,
    hireTeacher,
    setVacation,
    retireTeacher,
    sendToTeacher,
    activateIdea,
    trashId,
    trashAction,
    discard,
    retryWith,
    resumeInterrupted,
    abandonInterrupted,
    ignoreLimit,
    requestChanges,
    secondOpinion: async (taskId: string, sha: string, cancel: boolean) => {
      if (!real.repo || (!cancel && paused)) throw new Error(t.topBar.pausedChip);
      const bridge = desktopBridge();
      const report = await bridge?.opinion(real.repo, taskId, sha, cancel);
      if (report && (await bridge?.getRepo()) === real.repo)
        send({ type: 'opinion', now: Date.now(), taskId, report });
    },
    addReviewComment,
    removeReviewComment,
    wait: (taskId: string, dependency: string) =>
      send({ type: 'wait', taskId, dependency, now: Date.now() }),
    prioritize: (taskId: string, value: number) =>
      send({ type: 'priority', taskId, value, now: Date.now() }),
    addIdea: (input: unknown) => send({ type: 'createTask', input, now: Date.now() }),
    schedule: (input: unknown, cron: string) =>
      send({ type: 'createAutomation', input, cron, now: Date.now() }),
    reschedule: (automationId: string, cron: string, template?: unknown) =>
      send({ type: 'reschedule', automationId, cron, template, now: Date.now() }),
    toggleAutomation,
    runAutomation,
    deleteAutomation,
    restoreCheckpoint,
    approve,
    answerPermission,
    policy,
    archive,
    setStudentOrder,
    real,
  };
}

/** Los avisos de escritorio que quieres ahora mismo (ninguno en horas de silencio). */
function alertRequest(): AlertRequest {
  const quiet = quietAt(quietSettings(prefStore), new Date().getHours());
  return {
    language,
    kinds: quiet ? [] : desktopEvents.filter((x) => desktopEventOn(prefStore, x)),
  };
}
function canLeaveFiles() {
  return !document.querySelector('[data-dirty=true]') || window.confirm(t.dirtyWarning);
}
export type Classroom = ReturnType<typeof useClassroom>;

export interface PolicyHandlers {
  setLevel: (level: PermissionLevel) => void;
  accept: (key: string) => void;
  dismiss: (key: string) => void;
  remove: (key: string) => void;
}
