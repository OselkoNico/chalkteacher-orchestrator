import { useCallback, useEffect, useRef, useState, type Dispatch } from 'react';
import { z } from 'zod';
import type { Action } from './core/engine';
import {
  AgentDoneMessageSchema,
  AgentEventMessageSchema,
  buildPrompt,
  CliStatusSchema,
  isRealProvider,
  taskEffort,
  type CliStatus,
  type LiveEvent,
} from './core/live';
import type { ClassroomState } from './core/types';
import { desktopBridge } from './desktop';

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

/** Máximo de entradas por tarea que se guardan en memoria. */
const MAX_LIVE_ENTRIES = 500;

/**
 * Une el aula con los alumnos reales del proceso principal: lanza el CLI
 * cuando el motor le da una tarea a un alumno real, recoge lo que cuenta y
 * avisa al motor cuando termina. En el navegador no hay alumnos reales.
 */
export function useRealAgents(state: ClassroomState, send: Dispatch<Action>, loaded: boolean) {
  const bridge = desktopBridge();
  const [repo, setRepo] = useState<string | null>(null);
  const [repoError, setRepoError] = useState<string | null>(null);
  const [fileList, setFileList] = useState<{
    repo: string;
    files: string[];
    total: number;
  } | null>(null);
  const repoFiles = repo && fileList?.repo === repo ? fileList : null;
  const [clis, setClis] = useState<CliStatus | null>(null);
  const [live, setLive] = useState<Record<string, LiveEntry[]>>({});
  const [taskErrors, setTaskErrors] = useState<Record<string, string>>({});
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const started = useRef(new Set<string>());
  const nextId = useRef(1);

  useEffect(() => {
    if (!bridge) return;
    bridge.getRepo().then(setRepo, () => setRepo(null));
    bridge.cliStatus().then(
      (status) => setClis(CliStatusSchema.parse(status)),
      () => setClis(null),
    );

    const offEvent = bridge.onAgentEvent((raw) => {
      const message = AgentEventMessageSchema.safeParse(raw);
      if (!message.success) return;
      const { taskId, event } = message.data;
      send({ type: 'realActivity', now: Date.now(), taskId, event });
      setLive((all) => {
        const entries = [...(all[taskId] ?? []), { id: nextId.current++, event }];
        return { ...all, [taskId]: entries.slice(-MAX_LIVE_ENTRIES) };
      });
    });
    const offDone = bridge.onAgentDone((raw) => {
      const message = AgentDoneMessageSchema.safeParse(raw);
      if (!message.success) return;
      send({ type: 'realFinished', now: Date.now(), ...message.data });
    });
    return () => {
      offEvent();
      offDone();
    };
  }, [bridge, send]);

  // Cada tarea real en marcha que aún no tiene su CLI, lo pone a trabajar. Solo una vez:
  // una tarea sale de «lanzadas» cuando el estado ya dice que no está en marcha, no
  // cuando llega el aviso de fin (podría colarse un repintado antiguo y relanzarla).
  useEffect(() => {
    if (!bridge || !loaded) return;
    // Una tarea sale de «lanzadas» cuando deja de estar en marcha o cuando su CLI se
    // ha parado a pedir permiso: al aprobarlo, vuelve a lanzarse siguiendo su sesión.
    for (const id of started.current) {
      const task = state.tasks.find((t) => t.id === id);
      if (task?.status !== 'en_marcha' || task.permission?.state === 'pendiente') {
        started.current.delete(id);
      }
    }
    for (const task of state.tasks) {
      if (!task.real || task.status !== 'en_marcha' || started.current.has(task.id)) continue;
      if (task.permission?.state === 'pendiente') continue;
      const agent = state.agents.find((a) => a.id === task.agentId);
      if (!agent || !task.branch || !isRealProvider(task.providerId)) continue;
      started.current.add(task.id);
      bridge
        .startAgent({
          taskId: task.id,
          providerId: task.providerId,
          branch: task.branch,
          prompt: buildPrompt(task),
          effort: taskEffort(task),
          resume:
            task.permission?.state === 'aprobado' && task.sessionId
              ? {
                  sessionId: task.sessionId,
                  permission: {
                    tool: task.permission.tool,
                    command: task.permission.command,
                    reason: task.permission.reason,
                  },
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
  }, [bridge, loaded, state, send]);

  // Los archivos del repositorio: al elegirlo y cada vez que termina o se aprueba una tarea.
  const finished = state.tasks.filter((t) => t.real && t.status !== 'en_marcha').length;
  useEffect(() => {
    if (!bridge || !repo) return;
    let live = true;
    bridge.repoFiles().then(
      (list) => live && setFileList({ repo, ...list }),
      () => live && setFileList(null),
    );
    return () => {
      live = false;
    };
  }, [bridge, repo, finished]);

  const openFile = useCallback(
    (path: string) => void bridge?.openFile(path).catch(() => undefined),
    [bridge],
  );

  /** Elige proyecto; si ya había uno, guarda su aula y devuelve la del nuevo. */
  const chooseRepo = useCallback(
    async (current?: ClassroomState) => {
      if (!bridge) return null;
      const picked = await bridge.chooseRepo(current);
      setRepo(picked.path);
      setRepoError(picked.error);
      return picked;
    },
    [bridge],
  );

  const stop = useCallback((taskId: string) => void bridge?.stopAgent(taskId), [bridge]);

  const patch = useCallback(
    async (taskId: string) => (bridge ? bridge.taskPatch(taskId) : ''),
    [bridge],
  );

  /** Confirma en git los cambios de una tarea real. Devuelve si salió bien. */
  const confirm = useCallback(
    async (taskId: string, message: string) => {
      if (!bridge) return false;
      const result = await bridge.confirmTask(taskId, message);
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
      return result.ok;
    },
    [bridge],
  );

  return {
    available: bridge !== undefined,
    repo,
    repoError,
    chooseRepo,
    repoFiles,
    openFile,
    clis,
    live,
    taskErrors,
    stop,
    patch,
    confirm,
    approvals,
    dismissApproval: (taskId: string) =>
      setApprovals((all) => all.filter((a) => a.taskId !== taskId)),
  };
}

export type RealAgents = ReturnType<typeof useRealAgents>;
