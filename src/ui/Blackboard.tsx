import { useState, type FormEvent } from 'react';
import { TASK_STATUSES, STATUS_LABELS, type ClassroomState, type Task } from '../core/types';
import type { Classroom } from '../useClassroom';
import { agentLabel, formatTokens } from '../core/live';
import styles from './Blackboard.module.css';

const timeFormat = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' });

/** La pizarra: una sección por IA, con una columna por estado. */
export function Blackboard({
  classroom,
  onReview,
}: {
  classroom: Classroom;
  /** Lleva a la revisión de una tarea entregada. */
  onReview?: (taskId: string) => void;
}) {
  const { state, addProvider } = classroom;
  const [newProvider, setNewProvider] = useState('');

  function handleAddProvider(event: FormEvent) {
    event.preventDefault();
    if (newProvider.trim() === '') return;
    addProvider(newProvider);
    setNewProvider('');
  }

  const count = (status: Task['status']) => state.tasks.filter((t) => t.status === status).length;

  return (
    <div className={styles.wrap}>
      <div className={styles.slate}>
        {state.providers.map((provider) => (
          <section
            key={provider.id}
            className={styles.section}
            aria-label={`Sección de ${provider.name}`}
            data-testid={`seccion-${provider.id}`}
          >
            <h2 className={styles.sectionTitle}>
              {provider.name}
              <small>
                {state.agents
                  .filter((a) => a.providerId === provider.id)
                  .map((a) => `${a.animal} ${a.name}`)
                  .join(' · ') || 'sin alumnos todavía'}
              </small>
            </h2>
            <div className={styles.columns}>
              {TASK_STATUSES.map((status) => {
                const tasks = state.tasks.filter(
                  (t) => t.providerId === provider.id && t.status === status,
                );
                return (
                  <div key={status} className={styles.column} data-status={status}>
                    <h3 className={styles.columnTitle}>
                      {STATUS_LABELS[status]} <span className={styles.count}>{tasks.length}</span>
                    </h3>
                    {tasks.map((task) => (
                      <TaskCard
                        key={task.id}
                        task={task}
                        state={state}
                        classroom={classroom}
                        onReview={onReview}
                      />
                    ))}
                  </div>
                );
              })}
            </div>
          </section>
        ))}

        <p className={styles.scribble}>
          Hoy: {count('en_marcha')} en marcha, {count('en_revision')} para revisar y{' '}
          {count('bloqueada')} esperando.
        </p>

        <form className={styles.addProvider} onSubmit={handleAddProvider}>
          <label>
            Añadir otra IA al aula{' '}
            <input
              value={newProvider}
              onChange={(e) => setNewProvider(e.target.value)}
              placeholder="p. ej. OpenCode"
              maxLength={30}
            />
          </label>
          <button type="submit">Añadir</button>
        </form>
      </div>
    </div>
  );
}

function TaskCard({
  task,
  state,
  classroom,
  onReview,
}: {
  task: Task;
  state: ClassroomState;
  classroom: Classroom;
  onReview: ((taskId: string) => void) | undefined;
}) {
  const reviewable = task.status === 'en_revision' && onReview !== undefined;
  const worker = state.agents.find((a) => a.id === (task.agentId ?? task.assignedAgentId));
  const provider = state.providers.find((p) => p.id === (worker?.providerId ?? task.providerId));

  return (
    <article
      className={styles.card}
      data-testid={`tarea-${task.id}`}
      data-status={task.status}
      data-clicable={reviewable || undefined}
      title={reviewable ? 'Ir a la revisión' : undefined}
      onClick={(event) => {
        // Los botones de la ficha hacen lo suyo; el resto de la ficha lleva a la revisión.
        if (!reviewable || (event.target as HTMLElement).closest('button')) return;
        onReview(task.id);
      }}
    >
      <header className={styles.cardHead}>
        <strong>{task.id}</strong> {task.title}
      </header>
      {task.description && <p className={styles.description}>{task.description}</p>}
      {task.doneWhen && <p className={styles.description}>Terminada cuando: {task.doneWhen}</p>}
      {task.limits && <p className={styles.description}>Límites: {task.limits}</p>}
      <ul className={styles.meta}>
        <li>Zona: {task.zone}</li>
        <li>Presupuesto: {task.budget}</li>
        <li>
          {worker
            ? `${task.agentId ? 'Alumno' : 'Para'}: ${worker.animal} ${worker.name} · ${agentLabel(
                worker,
                provider?.name,
                classroom.real.clis,
                task.model,
              )}`
            : 'Para: el primero libre'}
        </li>
        {task.dependsOn.length > 0 && <li>Depende de: {task.dependsOn.join(', ')}</li>}
        {task.scheduledAt !== null && task.status === 'programada' && (
          <li>A las {timeFormat.format(task.scheduledAt)}</li>
        )}
        {task.waitingReason && <li className={styles.waiting}>Espera: {task.waitingReason}</li>}
        {task.failure && <li className={styles.waiting}>Falló: {task.failure}</li>}
        {task.usage && (
          <li>
            Tokens:{' '}
            {formatTokens(
              task.usage.inputTokens + task.usage.cachedTokens + task.usage.outputTokens,
            )}
          </li>
        )}
        {task.branch && <li className={styles.branch}>{task.branch}</li>}
      </ul>
      {task.status === 'en_marcha' && (
        <progress className={styles.progress} max={100} value={task.progress} />
      )}
      {task.status === 'idea' && (
        <button type="button" onClick={() => classroom.activateIdea(task.id)}>
          {task.failure ? 'Reintentar' : 'Activar'}
        </button>
      )}
      {task.status === 'en_revision' && (
        <div className={styles.cardActions}>
          {reviewable && (
            <button type="button" onClick={() => onReview(task.id)}>
              Revisar →
            </button>
          )}
          <button type="button" onClick={() => classroom.approve(task.id)}>
            Aprobar
          </button>
        </div>
      )}
    </article>
  );
}
