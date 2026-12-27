import { useEffect, useRef, type CSSProperties } from 'react';
import { Avatar } from './Avatar';
import {
  agentLabel,
  agentModel,
  isRealProvider,
  lastModel,
  SIGN_IN_COMMAND,
  taskEffort,
} from '../core/live';
import { Markdown } from './Markdown';
import { InterruptedBox } from './InterruptedBox';
import { PermissionBox } from './PermissionBox';
import { TEACHER_SEAT, type Agent, type ClassroomState, type Task } from '../core/types';
import { describeUsage } from '../core/limits';
import type { RealAgents } from '../useRealAgents';
import styles from './StudentTranscript.module.css';
import { t } from '../i18n';
import { PHASE_LABELS, taskPhase } from '../core/delivery';
import { studentName } from '../core/avatars';
import { teacherTask } from '../core/engine';

const s = t.transcript;

const TOOL_ICONS = { Leer: '📖', Editar: '✏️', Terminal: '⌨️', Buscar: '🔎', Otra: '🧩' } as const;

/**
 * Quien trabaja en la sesión: un alumno o el profesor cuando hace él mismo
 * una tarea (su pupitre es TEACHER_SEAT y su nombre, «Profesor Búho»).
 */
export type Worker = Pick<Agent, 'id' | 'animal' | 'providerId' | 'color'> & {
  name: string;
  /** El profesor: sus tareas dicen otra cosa al esperar y al final. */
  teacher?: boolean;
  /** El modelo con el que trabaja, si se sabe (el del profesor va en sus ajustes). */
  model?: string;
};

/** Un alumno como quien trabaja en la sesión. */
export function studentWorker(agent: Agent): Worker {
  return { ...agent, name: studentName(agent) };
}

/** El profesor como quien trabaja en la sesión de sus propias tareas. */
export function teacherWorker(
  state: ClassroomState,
  teacher: { animal: string; provider: string; model: string },
  name: string,
): Worker {
  const color =
    state.providers.find((p) => p.id === teacher.provider)?.color ?? 'var(--tiza-verde)';
  return {
    id: TEACHER_SEAT,
    animal: teacher.animal,
    providerId: teacher.provider,
    color,
    name,
    teacher: true,
    model: teacherTask(state)?.model ?? teacher.model,
  };
}

interface Props {
  state: ClassroomState;
  agent: Worker;
  real: RealAgents;
  onAnswerPermission: (taskId: string, allow: boolean, instruction?: string) => void;
  onResume: (taskId: string) => void;
  onAbandon: (taskId: string) => void;
}

/**
 * La sesión de un alumno, como la conversación de un agente en la app de
 * Claude o de Codex: lo que va haciendo en vivo, en solo lectura.
 */
export function StudentTranscript({
  state,
  agent,
  real,
  onAnswerPermission,
  onResume,
  onAbandon,
}: Props) {
  return (
    <section className={styles.transcript} aria-label={s.label(agent.name)}>
      <CliBar state={state} agent={agent} real={real} />
      <RealSession
        state={state}
        agent={agent}
        real={real}
        onAnswerPermission={onAnswerPermission}
        onResume={onResume}
        onAbandon={onAbandon}
      />
    </section>
  );
}

/**
 * Con qué trabaja el alumno: el CLI de su IA y su modelo, o qué falta para que
 * pueda trabajar (la app de escritorio, el CLI instalado, un repositorio).
 */
function CliBar({
  state,
  agent,
  real,
}: {
  state: ClassroomState;
  agent: Worker;
  real: RealAgents;
}) {
  const provider = state.providers.find((p) => p.id === agent.providerId);
  const cli = isRealProvider(agent.providerId) ? real.clis?.[agent.providerId] : undefined;
  const blocker = !real.available
    ? s.onlyDesktop
    : !isRealProvider(agent.providerId)
      ? s.noCliYet(provider?.name)
      : !cli?.version
        ? s.cliMissing(provider?.name ?? agent.providerId)
        : !real.repo
          ? s.chooseRepo
          : cli.signedIn === false
            ? s.cliSignedOut(provider?.name ?? agent.providerId, SIGN_IN_COMMAND[agent.providerId])
            : null;

  return (
    <div className={styles.modeBar} data-testid="cli-alumno">
      <span className={styles.modeInfo}>
        {blocker ??
          s.cliInfo(
            provider?.name,
            cli?.version ?? '',
            agentModel(agent, real.clis, agent.model ?? null, lastModel(state.tasks, agent.id)),
          )}
      </span>
    </div>
  );
}

/** La sesión del alumno: lo que cuenta su CLI, tarea a tarea. */
function RealSession({
  state,
  agent,
  real,
  onAnswerPermission,
  onResume,
  onAbandon,
}: {
  state: ClassroomState;
  agent: Worker;
  real: RealAgents;
  onAnswerPermission: (taskId: string, allow: boolean, instruction?: string) => void;
  onResume: (taskId: string) => void;
  onAbandon: (taskId: string) => void;
}) {
  const tasks = state.tasks.filter((t) => t.agentId === agent.id);
  const listRef = useRef<HTMLOListElement>(null);
  const total = tasks.reduce((n, t) => n + (real.live[t.id]?.length ?? 0), 0);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [total]);

  return (
    <>
      <ol ref={listRef} className={styles.entries} data-testid="transcripcion">
        {tasks.length === 0 && (
          <li className={styles.empty}>
            {agent.teacher ? s.teacherWaiting(agent.name) : s.waiting(agent.name)}
          </li>
        )}
        {tasks.map((task) => (
          <li key={task.id} className={styles.taskBlock}>
            <p className={styles.taskTitle}>
              {task.id} · {task.title}
              <span className={styles.usage}>
                {agentLabel(
                  agent,
                  state.providers.find((p) => p.id === agent.providerId)?.name,
                  real.clis,
                  task.model ?? task.teacher?.model ?? null,
                  null,
                  taskEffort(task),
                )}
              </span>
              <TaskSpend providerId={agent.providerId} task={task} />
            </p>
            <ol className={styles.inner}>
              {(real.live[task.id] ?? []).map(({ id, event }) =>
                event.kind === 'mensaje' ? (
                  <li key={id} className={styles.message}>
                    <span className={styles.avatar} aria-hidden="true">
                      <Avatar animal={agent.animal} size={28} />
                    </span>
                    <Markdown text={event.text} onOpenFile={real.openFile} />
                  </li>
                ) : event.kind === 'herramienta' ? (
                  <li key={id} className={styles.tool} data-tool={event.tool}>
                    <span aria-hidden="true">{TOOL_ICONS[event.tool]}</span>
                    <span className={styles.toolName}>{t.live.tools[event.tool]}</span>
                    <code className={styles.target}>{event.target}</code>
                    <span className={styles.detail}>{t.live.detail(event.detail)}</span>
                  </li>
                ) : event.kind === 'resultado' ? (
                  <li key={id} className={styles.tool} data-tool="Terminal" data-ok={event.ok}>
                    <span aria-hidden="true">{event.ok ? '✓' : '✗'}</span>
                    <span className={styles.toolName}>{s.exited}</span>
                    <code className={styles.target}>{event.command}</code>
                    <span className={styles.detail}>{event.ok ? s.ok : s.failed}</span>
                  </li>
                ) : event.kind === 'aviso' ? (
                  <li key={id} className={styles.notice}>
                    {event.text}
                  </li>
                ) : event.kind === 'nota' ? (
                  <li key={id} className={styles.cliNote}>
                    <details>
                      <summary>{s.cliNote}</summary>
                      {event.text}
                    </details>
                  </li>
                ) : null,
              )}
            </ol>
            {task.permission && <PermissionBox task={task} onAnswer={onAnswerPermission} />}
            <InterruptedBox task={task} onResume={onResume} onAbandon={onAbandon} />
            {task.status === 'en_marcha' &&
              task.permission?.state !== 'pendiente' &&
              task.interruption !== 'esperando' && (
                <div className={styles.working} data-testid="trabajando">
                  <span
                    className={`${styles.pulse} ia`}
                    style={{ '--ia': agent.color } as CSSProperties}
                    aria-hidden="true"
                  />
                  {s.workingOn(task.id)}
                  {phaseSuffix(task)}…
                  <button type="button" className={styles.stop} onClick={() => real.stop(task.id)}>
                    {s.stop}
                  </button>
                </div>
              )}
            {task.failure && task.status === 'idea' && (
              <p className={styles.failure}>
                {task.denied ? s.permissionDenied : s.couldNotFinish}
                {task.failure}
              </p>
            )}
          </li>
        ))}
      </ol>
      <p className={styles.realNote}>
        {agent.teacher ? s.teacherNoWriting : s.noWritingWhileWorking}
      </p>
    </>
  );
}

/** Lo que lleva gastado la tarea: tokens de la tarea, caché y coste, o por qué aún no se sabe. */
function TaskSpend({ providerId, task }: { providerId: string; task: Task }) {
  const spent = describeUsage(providerId, task.usage, task.status === 'en_marcha');
  return (
    <span className={styles.usage} data-testid="gasto-tarea" title={s.spendHint}>
      {spent.task} · {spent.cache} · {spent.cost}
    </span>
  );
}

/** « · explorando»: en qué anda, deducido de sus herramientas. */
function phaseSuffix(task: Task): string {
  const phase = taskPhase(task);
  return phase ? ` · ${PHASE_LABELS[phase]}` : '';
}
