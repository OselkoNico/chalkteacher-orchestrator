import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import { createDemoClassroom } from './core/demo';
import { interruptRealTasks, reducer } from './core/engine';
import { answerTeacher, type TaskDraft } from './core/teacherBot';
import { answerStudent, studentTranscript } from './core/transcript';
import { ClassroomStateSchema, type ClassroomState } from './core/types';
import type { PermissionLevel } from './core/policy';
import { desktopBridge } from './desktop';
import { useRealAgents } from './useRealAgents';
import { emptyClassroom, isLocalCommand, teacherTitle, transferBlocker } from './core/teacherBrain';
import { useTeacher, type TeacherLine } from './useTeacher';

/** Cada cuánto avanza el reloj de la clase. */
export const TICK_MS = 1000;

/** Máximo de mensajes que guarda el chat. */
export const MAX_CHAT_MESSAGES = 200;

export interface ChatMessage {
  id: number;
  from: 'tu' | 'profesor';
  text: string;
  at: number;
  /** El profesor real contesta en markdown. */
  markdown?: boolean;
  /** Con qué modelo pensó y cuánto gastó. */
  meta?: string;
}

/** Lo que le escribes a un alumno en su sesión, y lo que contesta. */
export interface StudentNote {
  id: number;
  /** Posición en su transcripción cuando lo escribiste: ahí se intercala. */
  position: number;
  text: string;
  reply: string;
  at: number;
}

/** Tiempo que espera tras un cambio antes de guardarlo en la app de escritorio. */
export const SAVE_DELAY_MS = 400;

type HookAction =
  | Parameters<typeof reducer>[1]
  | { type: 'reset'; now: number }
  | { type: 'load'; now: number; state: ClassroomState };

function hookReducer(state: ClassroomState, action: HookAction): ClassroomState {
  if (action.type === 'reset') return createDemoClassroom(action.now);
  if (action.type === 'load') return interruptRealTasks(action.state, action.now);
  return reducer(state, action);
}

function welcome(now: number): ChatMessage[] {
  return [
    {
      id: 1,
      from: 'profesor',
      text: '¡Hola, Osel! Cuéntame qué quieres hacer, o usa las sugerencias de abajo.',
      at: now,
    },
  ];
}

/**
 * Une el motor puro con React: guarda el estado, avanza el reloj y ofrece las
 * acciones del profesor y su chat a los componentes.
 */
export function useClassroom() {
  const [state, send] = useReducer(hookReducer, undefined, () => createDemoClassroom(Date.now()));
  const [paused, setPaused] = useState(false);
  const [chat, setChat] = useState<ChatMessage[]>(() => welcome(Date.now()));
  /** La tarea que se está preparando con el profesor, si hay una. */
  const [draft, setDraft] = useState<TaskDraft | null>(null);
  const [studentNotes, setStudentNotes] = useState<Record<string, StudentNote[]>>({});

  // En la app de escritorio, el aula se recupera de SQLite al abrir y se guarda
  // tras cada cambio. En el navegador no hay puente y no se guarda nada.
  const [loaded, setLoaded] = useState(() => desktopBridge() === undefined);
  useEffect(() => {
    const bridge = desktopBridge();
    if (!bridge) return;
    bridge
      .loadClassroom()
      .then((saved) => {
        const parsed = ClassroomStateSchema.safeParse(saved);
        if (parsed.success) send({ type: 'load', now: Date.now(), state: parsed.data });
      })
      .catch((error: unknown) => console.error('No se pudo recuperar el aula', error))
      .finally(() => setLoaded(true));
  }, []);

  useEffect(() => {
    const bridge = desktopBridge();
    if (!bridge || !loaded) return;
    const timer = window.setTimeout(() => {
      bridge.saveClassroom(state).catch((error: unknown) => {
        console.error('No se pudo guardar el aula', error);
      });
    }, SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [state, loaded]);

  useEffect(() => {
    if (paused || !loaded) return;
    const timer = window.setInterval(() => send({ type: 'tick', now: Date.now() }), TICK_MS);
    return () => window.clearInterval(timer);
  }, [paused, loaded]);

  const activateIdea = useCallback(
    (taskId: string) => send({ type: 'activateIdea', now: Date.now(), taskId }),
    [],
  );
  const real = useRealAgents(state, send, loaded);

  /** Añade mensajes al chat, sin pasar del máximo. */
  const say = useCallback((lines: TeacherLine[]) => {
    const now = Date.now();
    setChat((current) => {
      let lastId = current.at(-1)?.id ?? 0;
      const added = lines.map((line) => ({ ...line, id: ++lastId, at: now }));
      return [...current, ...added].slice(-MAX_CHAT_MESSAGES);
    });
  }, []);
  const restartChat = useCallback((lines: TeacherLine[]) => {
    const now = Date.now();
    setChat(lines.map((line, i) => ({ ...line, id: i + 1, at: now })));
  }, []);
  const teacher = useTeacher(state, send, real.repo, say, restartChat);
  /** Por qué no se ha podido trasladar al profesor, para enseñarlo en su recuadro. */
  const [transferError, setTransferError] = useState<string | null>(null);

  /**
   * Elegir proyecto, o trasladar al profesor a otro: el aula que se deja se
   * guarda con su proyecto y se trae la del nuevo; el chat empieza de nuevo.
   */
  const transferTeacher = useCallback(async () => {
    const leaving = real.repo;
    if (leaving) {
      const blocker = transferBlocker(state);
      setTransferError(blocker);
      if (blocker) return;
    }
    const picked = await real.chooseRepo(leaving ? state : undefined);
    if (!picked || !leaving || picked.path === leaving || !picked.path) return;
    const saved = ClassroomStateSchema.safeParse(picked.state);
    const now = Date.now();
    send({ type: 'load', now, state: saved.success ? saved.data : emptyClassroom(state) });
    setDraft(null);
    teacher.forget();
    const name = picked.path.split('/').filter(Boolean).at(-1) ?? 'el proyecto nuevo';
    const who = teacher.config ? teacherTitle(teacher.config) : 'el profesor';
    restartChat([
      {
        from: 'profesor',
        text: picked.teacherMoved
          ? `Ya estoy en ${name}, director. Soy el ${who}: cuéntame qué quieres hacer aquí.`
          : `Ya estás en ${name}.${saved.success ? ' Su pizarra está como la dejaste.' : ''}`,
      },
    ]);
  }, [real, state, teacher, restartChat]);

  /** Aprobar una tarea real es confirmar sus cambios en su rama; si git falla, no se aprueba. */
  const approve = useCallback(
    (taskId: string) => {
      const task = state.tasks.find((t) => t.id === taskId);
      if (!task?.real) {
        send({ type: 'approve', now: Date.now(), taskId });
        return;
      }
      void real.confirm(taskId, `${task.id}: ${task.title}`).then((ok) => {
        if (ok) send({ type: 'approve', now: Date.now(), taskId });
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
  /** Descarta una tarea real que no salió: se borran su carpeta y su rama. */
  const discard = useCallback(
    (taskId: string) => {
      const task = state.tasks.find((t) => t.id === taskId);
      if (!task?.real) return;
      void real.discard(taskId, task.branch).then((ok) => {
        if (ok) send({ type: 'discard', now: Date.now(), taskId });
      });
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
  const setAgentReal = useCallback(
    (agentId: string, isReal: boolean) =>
      send({ type: 'setAgentReal', now: Date.now(), agentId, real: isReal }),
    [],
  );
  const addProvider = useCallback(
    (name: string) => send({ type: 'addProvider', now: Date.now(), input: { name } }),
    [],
  );
  /** Qué animales salen como alumnos de una IA y en qué orden (solo estético). */
  const setStudentOrder = useCallback(
    (providerId: string, order: string[]) =>
      send({ type: 'setStudentOrder', now: Date.now(), providerId, order }),
    [],
  );
  const reset = useCallback(() => {
    const now = Date.now();
    send({ type: 'reset', now });
    setChat(welcome(now));
    setDraft(null);
    teacher.forget();
    setStudentNotes({});
  }, [teacher]);

  /**
   * Manda un mensaje al profesor. Si la conversación termina en una orden, el
   * motor la vuelve a validar antes de ejecutarla. En el chat solo hay
   * conversación: los avisos van a la pizarra y al panel del proyecto.
   */
  const sendToTeacher = useCallback(
    (text: string) => {
      const now = Date.now();
      // Con el profesor real, lo que el código sabe hacer no gasta tokens y la
      // ficha se confirma o se cancela sin preguntar al modelo.
      if (teacher.available && !isLocalCommand(text)) {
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
        return;
      }
      const answer = answerTeacher(state, text, draft ?? undefined);
      if (answer.command) send({ ...answer.command, now });
      setDraft(answer.draft ?? null);
      setChat((current) => {
        const lastId = current.at(-1)?.id ?? 0;
        const next: ChatMessage[] = [
          ...current,
          { id: lastId + 1, from: 'tu', text: text.trim(), at: now },
          { id: lastId + 2, from: 'profesor', text: answer.reply, at: now },
        ];
        return next.slice(-MAX_CHAT_MESSAGES);
      });
    },
    [state, draft, teacher, say],
  );

  /** Manda un mensaje a la sesión de un alumno. En la maqueta contesta solo. */
  const sendToStudent = useCallback(
    (agentId: string, text: string) => {
      const note: Omit<StudentNote, 'id'> = {
        position: studentTranscript(state, agentId).length,
        text: text.trim(),
        reply: answerStudent(state, agentId, text),
        at: Date.now(),
      };
      setStudentNotes((all) => {
        const notes = all[agentId] ?? [];
        const next = [...notes, { ...note, id: (notes.at(-1)?.id ?? 0) + 1 }];
        return { ...all, [agentId]: next.slice(-MAX_CHAT_MESSAGES) };
      });
    },
    [state],
  );

  return {
    state,
    studentNotes,
    sendToStudent,
    paused,
    setPaused,
    chat,
    draft,
    teacher,
    transferTeacher,
    transferError,
    sendToTeacher,
    activateIdea,
    discard,
    retryWith,
    approve,
    answerPermission,
    policy,
    archive,
    addProvider,
    setStudentOrder,
    reset,
    real,
    setAgentReal,
  };
}

export type Classroom = ReturnType<typeof useClassroom>;

export interface PolicyHandlers {
  setLevel: (level: PermissionLevel) => void;
  accept: (key: string) => void;
  dismiss: (key: string) => void;
  remove: (key: string) => void;
}
