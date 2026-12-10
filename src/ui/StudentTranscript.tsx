import { useEffect, useRef } from 'react';
import { Avatar } from './Avatar';
import { agentLabel, agentModel, isRealProvider, lastModel, taskEffort } from '../core/live';
import { Markdown } from './Markdown';
import { InterruptedBox } from './InterruptedBox';
import { PermissionBox } from './PermissionBox';
import { studentTranscript } from '../core/transcript';
import type { Agent, ClassroomState, Task } from '../core/types';
import { describeUsage } from '../core/limits';
import type { StudentNote } from '../useClassroom';
import type { RealAgents } from '../useRealAgents';
import { Composer } from './Composer';
import styles from './StudentTranscript.module.css';
import { PHASE_LABELS, taskPhase } from '../core/delivery';

const TOOL_ICONS = { Leer: '📖', Editar: '✏️', Terminal: '⌨️', Buscar: '🔎', Otra: '🧩' } as const;

interface Props {
  state: ClassroomState;
  agent: Agent;
  notes: StudentNote[];
  onSend: (text: string) => void;
  real: RealAgents;
  onSetReal: (real: boolean) => void;
  onAnswerPermission: (taskId: string, allow: boolean, instruction?: string) => void;
  onResume: (taskId: string) => void;
  onAbandon: (taskId: string) => void;
}

/**
 * La sesión de un alumno, como la conversación de un agente en la app de
 * Claude o de Codex: lo que va haciendo en vivo y una caja para intervenir.
 */
export function StudentTranscript({
  state,
  agent,
  notes,
  onSend,
  real,
  onSetReal,
  onAnswerPermission,
  onResume,
  onAbandon,
}: Props) {
  return (
    <section className={styles.transcript} aria-label={`Lo que hace ${agent.name}`}>
      <ModeBar state={state} agent={agent} real={real} onSetReal={onSetReal} />
      {agent.real ? (
        <RealSession
          state={state}
          agent={agent}
          real={real}
          onAnswerPermission={onAnswerPermission}
          onResume={onResume}
          onAbandon={onAbandon}
        />
      ) : (
        <SimulatedSession state={state} agent={agent} notes={notes} onSend={onSend} />
      )}
    </section>
  );
}

/**
 * Simulado o real. Para hacerlo real hacen falta la app de escritorio, el CLI
 * de su IA instalado, un repositorio elegido y el alumno libre.
 */
function ModeBar({
  state,
  agent,
  real,
  onSetReal,
}: {
  state: ClassroomState;
  agent: Agent;
  real: RealAgents;
  onSetReal: (real: boolean) => void;
}) {
  const provider = state.providers.find((p) => p.id === agent.providerId);
  const cli = isRealProvider(agent.providerId) ? real.clis?.[agent.providerId] : undefined;
  const busy = agent.currentTaskId !== null;
  const blocker = !real.available
    ? 'Los alumnos reales solo funcionan en la app de escritorio.'
    : !isRealProvider(agent.providerId)
      ? `${provider?.name ?? 'Esta IA'} aún no puede tener alumnos reales.`
      : !cli?.version
        ? `No encuentro el CLI de ${provider?.name ?? agent.providerId}. Instálalo e inicia sesión en tu terminal.`
        : !real.repo
          ? 'Elige el repositorio del proyecto en la pestaña Proyecto.'
          : null;

  return (
    <div className={styles.modeBar} data-testid="modo-alumno">
      <div className={styles.seg} role="group" aria-label="Modo del alumno">
        <button
          type="button"
          aria-pressed={!agent.real}
          disabled={busy}
          onClick={() => onSetReal(false)}
        >
          Simulado
        </button>
        <button
          type="button"
          aria-pressed={agent.real}
          disabled={busy || (blocker !== null && !agent.real)}
          onClick={() => onSetReal(true)}
        >
          Real
        </button>
      </div>
      <span className={styles.modeInfo}>
        {agent.real && cli?.version
          ? `${provider?.name} CLI ${cli.version} · ${agentModel(agent, real.clis, null, lastModel(state.tasks, agent.id))} · trabaja en una rama aparte de tu repositorio`
          : (blocker ??
            (busy
              ? 'Termina su tarea antes de cambiar de modo.'
              : 'Listo para trabajar de verdad.'))}
      </span>
    </div>
  );
}

/** La sesión de un alumno real: lo que cuenta su CLI, tarea a tarea. */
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
  const tasks = state.tasks.filter((t) => t.agentId === agent.id && t.real);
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
            {agent.name} es real y está esperando. Cuando el profesor le dé una tarea, aquí verás en
            vivo lo que hace su CLI.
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
        A un alumno real no se le escribe mientras trabaja: lo que necesite, pídeselo al profesor
        como tarea nueva.
      </p>
    </>
  );
}

function SimulatedSession({
  state,
  agent,
  notes,
  onSend,
}: {
  state: ClassroomState;
  agent: Agent;
  notes: StudentNote[];
  onSend: (text: string) => void;
}) {
  const entries = studentTranscript(state, agent.id);
  const notesAt = (position: number) => notes.filter((n) => n.position === position);
  const task = state.tasks.find((t) => t.id === agent.currentTaskId);
  const listRef = useRef<HTMLOListElement>(null);

  // Sigue el final de la transcripción mientras el alumno trabaja.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [entries.length, notes.length]);

  return (
    <>
      <ol ref={listRef} className={styles.entries} data-testid="transcripcion">
        {entries.length === 0 && (
          <li className={styles.empty}>
            {agent.name} todavía no ha hecho nada. Cuando el profesor le dé una tarea, aquí verás lo
            que va haciendo.
          </li>
        )}
        {entries.map((entry, index) => [
          ...notesAt(index).map((note) => (
            <NoteItems key={`nota-${note.id}`} note={note} agent={agent} />
          )),
          entry.kind === 'mensaje' ? (
            <li key={entry.key} className={styles.message}>
              <span className={styles.avatar} aria-hidden="true">
                <Avatar animal={agent.animal} size={28} />
              </span>
              <p>{entry.text}</p>
            </li>
          ) : (
            <li key={entry.key} className={styles.tool} data-tool={entry.tool}>
              <span aria-hidden="true">{TOOL_ICONS[entry.tool]}</span>
              <span className={styles.toolName}>{entry.tool}</span>
              <code className={styles.target}>{entry.target}</code>
              <span className={styles.detail}>{entry.detail}</span>
            </li>
          ),
        ])}
        {notes
          .filter((n) => n.position >= entries.length)
          .map((note) => (
            <NoteItems key={`nota-${note.id}`} note={note} agent={agent} />
          ))}
        {task && (
          <li className={styles.working} data-testid="trabajando">
            <span className={styles.pulse} style={{ background: agent.color }} aria-hidden="true" />
            Trabajando en {task.id}… {task.progress} %
          </li>
        )}
      </ol>
      <Composer
        label={`Mensaje para ${agent.name}`}
        placeholder={`Escribe a ${agent.name}… (las tareas nuevas, mejor al profesor)`}
        onSend={onSend}
      />
    </>
  );
}

/** Tu mensaje y la respuesta del alumno, dentro de su transcripción. */
function NoteItems({ note, agent }: { note: StudentNote; agent: Agent }) {
  return (
    <>
      <li className={styles.mine} data-from="tu">
        <p>{note.text}</p>
      </li>
      <li className={styles.message}>
        <span className={styles.avatar} aria-hidden="true">
          <Avatar animal={agent.animal} size={28} />
        </span>
        <p>{note.reply}</p>
      </li>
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
