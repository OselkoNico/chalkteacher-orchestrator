import type { Agent, ClassroomState } from '../core/types';
import styles from './AgentList.module.css';

interface Props {
  state: ClassroomState;
  /** Alumno elegido para ver su trabajo en el panel derecho. null es el profesor (todo). */
  selectedAgentId: string | null;
  onSelect: (agentId: string | null) => void;
}

/**
 * Columna izquierda: el profesor siempre el primero y, debajo, los pupitres en
 * el orden del array de alumnos, que nunca se reordena.
 */
export function AgentList({ state, selectedAgentId, onSelect }: Props) {
  return (
    <nav className={styles.list} aria-label="Agentes">
      <section className={styles.teacher} aria-label="Profesor">
        <span className={styles.mascot} aria-hidden="true">
          🦉
        </span>
        <div className={styles.body}>
          <h2 className={styles.teacherName}>Profesor Búho</h2>
          <span className={styles.summary} data-testid="resumen-profesor">
            {summary(state)}
          </span>
          {selectedAgentId !== null && (
            <button type="button" className={styles.showAll} onClick={() => onSelect(null)}>
              Ver el trabajo de todos
            </button>
          )}
        </div>
      </section>

      <h3 className={styles.heading}>Pupitres</h3>
      <ol className={styles.seats} data-testid="pupitres">
        {state.agents.map((agent, index) => (
          <StudentRow
            key={agent.id}
            agent={agent}
            seat={index + 1}
            state={state}
            selected={selectedAgentId === agent.id}
            onSelect={() => onSelect(selectedAgentId === agent.id ? null : agent.id)}
          />
        ))}
      </ol>
    </nav>
  );
}

function StudentRow({
  agent,
  seat,
  state,
  selected,
  onSelect,
}: {
  agent: Agent;
  seat: number;
  state: ClassroomState;
  selected: boolean;
  onSelect: () => void;
}) {
  const provider = state.providers.find((p) => p.id === agent.providerId);
  const task = state.tasks.find((t) => t.id === agent.currentTaskId);

  return (
    <li data-testid={`alumno-${agent.id}`}>
      <button
        type="button"
        className={styles.student}
        style={{ borderColor: selected ? agent.color : undefined }}
        aria-pressed={selected}
        aria-label={`Pupitre ${seat}: ${agent.name}`}
        onClick={onSelect}
      >
        <span className={styles.animal} aria-hidden="true">
          {agent.animal}
        </span>
        <span className={styles.body}>
          <span className={styles.nameRow}>
            <strong>{agent.name}</strong>
            <span className={styles.provider} style={{ color: provider?.color }}>
              {provider?.name ?? agent.providerId}
            </span>
          </span>
          <span className={styles.status}>
            <span
              className={task ? styles.dotBusy : styles.dotFree}
              style={task ? { background: agent.color } : undefined}
              aria-hidden="true"
            />
            <span data-testid="estado-alumno">{task ? 'Trabajando' : 'Libre'}</span>
            {task && <span className={styles.taskId}> · {task.id}</span>}
          </span>
          {task && (
            <progress
              className={styles.progress}
              max={100}
              value={task.progress}
              aria-label={`Progreso de ${task.id}`}
            />
          )}
          <span className={styles.meta}>
            {agent.model} · esfuerzo {agent.effort} · despertado {agent.wakeCount}{' '}
            {agent.wakeCount === 1 ? 'vez' : 'veces'}
          </span>
        </span>
      </button>
    </li>
  );
}

function summary(state: ClassroomState): string {
  const count = (status: string) => state.tasks.filter((t) => t.status === status).length;
  const working = count('en_marcha');
  const waiting = count('bloqueada');
  const review = count('en_revision');

  const parts = [`${working} trabajando`];
  if (waiting > 0) parts.push(`${waiting} esperando`);
  if (review > 0) parts.push(`${review} para revisar`);
  return parts.join(' · ');
}
