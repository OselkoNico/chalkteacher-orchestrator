import type { Agent, ClassroomState } from '../core/types';
import styles from './StudentGrid.module.css';

/**
 * Los pupitres. Se pintan en el orden del array de alumnos, que nunca se
 * reordena: un alumno que termina se queda en su sitio.
 */
export function StudentGrid({ state }: { state: ClassroomState }) {
  return (
    <section aria-label="Alumnos">
      <h2 className={styles.title}>Pupitres</h2>
      <ol className={styles.grid}>
        {state.agents.map((agent, index) => (
          <StudentCard key={agent.id} agent={agent} seat={index + 1} state={state} />
        ))}
      </ol>
    </section>
  );
}

function StudentCard({
  agent,
  seat,
  state,
}: {
  agent: Agent;
  seat: number;
  state: ClassroomState;
}) {
  const provider = state.providers.find((p) => p.id === agent.providerId);
  const task = state.tasks.find((t) => t.id === agent.currentTaskId);
  const busy = task !== undefined;

  return (
    <li
      className={styles.card}
      style={{ borderColor: agent.color }}
      data-testid={`alumno-${agent.id}`}
      aria-label={`Pupitre ${seat}: ${agent.name}`}
    >
      <div className={styles.head}>
        <span className={styles.animal} aria-hidden="true">
          {agent.animal}
        </span>
        <div>
          <h3 className={styles.name}>{agent.name}</h3>
          <span className={styles.provider} style={{ color: provider?.color }}>
            {provider?.name ?? agent.providerId}
          </span>
        </div>
        <span className={styles.seat}>#{seat}</span>
      </div>

      <dl className={styles.details}>
        <dt>Modelo</dt>
        <dd>{agent.model}</dd>
        <dt>Esfuerzo</dt>
        <dd>{agent.effort}</dd>
        <dt>Estado</dt>
        <dd data-testid="estado-alumno">{busy ? 'Trabajando' : 'Libre'}</dd>
        <dt>Tarea</dt>
        <dd>{task ? `${task.id} · ${task.title}` : '—'}</dd>
        <dt>Rama</dt>
        <dd className={styles.branch}>{task?.branch ?? '—'}</dd>
        <dt>Despertado</dt>
        <dd>
          {agent.wakeCount} {agent.wakeCount === 1 ? 'vez' : 'veces'}
        </dd>
      </dl>

      {task && (
        <progress
          className={styles.progress}
          max={100}
          value={task.progress}
          aria-label={`Progreso de ${task.id}`}
        />
      )}
    </li>
  );
}
