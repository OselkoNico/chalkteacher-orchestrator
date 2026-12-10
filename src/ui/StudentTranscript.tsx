import { useEffect, useRef } from 'react';
import { Avatar } from './Avatar';
import { agentLabel, agentModel, isRealProvider, lastModel, taskEffort } from '../core/live';
import { Markdown } from './Markdown';
import { InterruptedBox } from './InterruptedBox';
import { PermissionBox } from './PermissionBox';
import type { Agent, ClassroomState, Task } from '../core/types';
import { describeUsage } from '../core/limits';
import type { RealAgents } from '../useRealAgents';
import styles from './StudentTranscript.module.css';
import { PHASE_LABELS, taskPhase } from '../core/delivery';

const TOOL_ICONS = { Leer: '📖', Editar: '✏️', Terminal: '⌨️', Buscar: '🔎', Otra: '🧩' } as const;

interface Props {
  state: ClassroomState;
  agent: Agent;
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
    <section className={styles.transcript} aria-label={`Lo que hace ${agent.name}`}>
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
function CliBar({ state, agent, real }: { state: ClassroomState; agent: Agent; real: RealAgents }) {
  const provider = state.providers.find((p) => p.id === agent.providerId);
  const cli = isRealProvider(agent.providerId) ? real.clis?.[agent.providerId] : undefined;
  const blocker = !real.available
    ? 'Los alumnos solo trabajan en la app de escritorio.'
    : !isRealProvider(agent.providerId)
      ? `${provider?.name ?? 'Esta IA'} todavía no tiene CLI en Chalkteacher.`
      : !cli?.version
        ? `No encuentro el CLI de ${provider?.name ?? agent.providerId}. Instálalo e inicia sesión en tu terminal.`
        : !real.repo
          ? 'Elige el repositorio del proyecto en la barra lateral.'
          : null;

  return (
    <div className={styles.modeBar} data-testid="cli-alumno">
      <span className={styles.modeInfo}>
        {blocker ??
          `${provider?.name} CLI ${cli?.version ?? ''} · ${agentModel(agent, real.clis, null, lastModel(state.tasks, agent.id))} · trabaja en una rama aparte de tu repositorio`}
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
  agent: Agent;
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
            {agent.name} está esperando. Cuando el profesor le dé una tarea, aquí verás en vivo lo
            que hace su CLI.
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
                  task.model,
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
                    <span className={styles.toolName}>{event.tool}</span>
                    <code className={styles.target}>{event.target}</code>
                    <span className={styles.detail}>{event.detail}</span>
                  </li>
                ) : event.kind === 'resultado' ? (
                  <li key={id} className={styles.tool} data-tool="Terminal" data-ok={event.ok}>
                    <span aria-hidden="true">{event.ok ? '✓' : '✗'}</span>
                    <span className={styles.toolName}>Salió</span>
                    <code className={styles.target}>{event.command}</code>
                    <span className={styles.detail}>{event.ok ? 'bien' : 'falló'}</span>
                  </li>
                ) : event.kind === 'aviso' ? (
                  <li key={id} className={styles.notice}>
                    {event.text}
                  </li>
                ) : event.kind === 'nota' ? (
                  <li key={id} className={styles.cliNote}>
                    <details>
                      <summary>Aviso del CLI, no es un error</summary>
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
                    className={styles.pulse}
                    style={{ background: agent.color }}
                    aria-hidden="true"
                  />
                  Trabajando en {task.id}
                  {phaseSuffix(task)}…
                  <button type="button" className={styles.stop} onClick={() => real.stop(task.id)}>
                    Parar
                  </button>
                </div>
              )}
            {task.failure && task.status === 'idea' && (
              <p className={styles.failure}>
                {task.denied ? 'Permiso denegado. ' : 'No pudo terminar: '}
                {task.failure}
              </p>
            )}
          </li>
        ))}
      </ol>
      <p className={styles.realNote}>
        A un alumno no se le escribe mientras trabaja: lo que necesite, pídeselo al profesor como
        tarea nueva.
      </p>
    </>
  );
}

/** Lo que lleva gastado la tarea: tokens de la tarea, caché y coste, o por qué aún no se sabe. */
function TaskSpend({ providerId, task }: { providerId: string; task: Task }) {
  const spent = describeUsage(providerId, task.usage, task.status === 'en_marcha');
  return (
    <span
      className={styles.usage}
      data-testid="gasto-tarea"
      title="Tokens de la tarea (entrada nueva y salida) · leídos de caché (mucho más baratos) · coste que estima el CLI"
    >
      {spent.task} · {spent.cache} · {spent.cost}
    </span>
  );
}

/** « · explorando»: en qué anda, deducido de sus herramientas. */
function phaseSuffix(task: Task): string {
  const phase = taskPhase(task);
  return phase ? ` · ${PHASE_LABELS[phase]}` : '';
}
