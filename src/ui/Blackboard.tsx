import { boardStatus } from '../core/engine';
import { useState, type FormEvent } from 'react';
import { Avatar } from './Avatar';
import { TASK_STATUSES, STATUS_LABELS, type ClassroomState, type Task } from '../core/types';
import type { Classroom } from '../useClassroom';
import { agentLabel, formatTokens, taskEffort } from '../core/live';
import { InterruptedBox } from './InterruptedBox';
import { PermissionBox } from './PermissionBox';
import { waitLabel } from '../core/teacherBrain';
import styles from './Blackboard.module.css';

/** Terminadas que se ven sin desplegar en cada sección. */
const DONE_VISIBLE = 2;

const timeFormat = new Intl.DateTimeFormat('es-ES', {
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

/** Las columnas de cada IA. Ideas y Programadas van aparte, debajo, para que las fichas respiren. */
const BOARD_STATUSES = TASK_STATUSES.filter((s) => s !== 'idea' && s !== 'programada');

/** La pizarra: una sección por IA con lo que está en curso, y debajo el baúl de ideas y las programadas. */
export function Blackboard({
  classroom,
  onReview,
  mode = 'pizarra',
}: {
  classroom: Classroom;
  /** La pizarra de las IA, o una de sus bandejas aparte (baúl de ideas, programadas). */
  mode?: 'pizarra' | 'ideas' | 'programadas';
  /** Lleva a la revisión de una tarea entregada. */
  onReview?: (taskId: string) => void;
}) {
  const { state, addProvider } = classroom;
  const [newProvider, setNewProvider] = useState('');
  const [showAllDone, setShowAllDone] = useState<string[]>([]);

  function handleAddProvider(event: FormEvent) {
    event.preventDefault();
    if (newProvider.trim() === '') return;
    addProvider(newProvider);
    setNewProvider('');
  }

  const count = (status: Task['status']) =>
    state.tasks.filter((t) => boardStatus(t) === status && !t.archived).length;
  const ideas = state.tasks.filter((t) => t.status === 'idea' && !t.archived);
  const scheduled = state.tasks
    .filter((t) => t.status === 'programada' && !t.archived)
    // Primero las de hora, por orden; luego las que solo esperan a otra tarea.
    .sort((a, b) => (a.scheduledAt ?? Infinity) - (b.scheduledAt ?? Infinity));

  if (mode !== 'pizarra') {
    return (
      <div className={styles.wrap}>
        <div className={styles.slate}>
          {mode === 'ideas' ? (
            <section className={styles.tray} aria-label="Baúl de ideas" data-testid="baul-ideas">
              <h2 className={styles.trayTitle}>
                Baúl de ideas <span className={styles.count}>{ideas.length}</span>
                <small>No arrancan solas: mándalas a la pizarra cuando quieras.</small>
              </h2>
              <div className={styles.trayCards}>
                {ideas.length === 0 && <p className={styles.empty}>Vacío.</p>}
                {ideas.map((task) => (
                  <TaskCard
                    key={task.id}
                    task={task}
                    state={state}
                    classroom={classroom}
                    onReview={onReview}
                    showProvider
                  />
                ))}
              </div>
            </section>
          ) : (
            <section className={styles.tray} aria-label="Programadas" data-testid="programadas">
              <h2 className={styles.trayTitle}>
                Programadas <span className={styles.count}>{scheduled.length}</span>
                <small>
                  Pasan solas a la pizarra a su hora o cuando termina la tarea a la que esperan.
                </small>
              </h2>
              <div className={styles.trayCards}>
                {scheduled.length === 0 && <p className={styles.empty}>Ninguna.</p>}
                {scheduled.map((task) => (
                  <TaskCard
                    key={task.id}
                    task={task}
                    state={state}
                    classroom={classroom}
                    onReview={onReview}
                    showProvider
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    );
  }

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
                  .map((a) => a.name)
                  .join(' · ') || 'sin alumnos todavía'}
              </small>
            </h2>
            <div className={styles.columns}>
              {BOARD_STATUSES.map((status) => {
                const all = state.tasks.filter(
                  (t) => t.providerId === provider.id && boardStatus(t) === status && !t.archived,
                );
                // Las terminadas no se acumulan: se ven las últimas y el resto se despliega.
                const folded = status === 'terminada' && !showAllDone.includes(provider.id);
                const tasks = folded ? all.slice(-DONE_VISIBLE) : all;
                return (
                  <div key={status} className={styles.column} data-status={status}>
                    <h3 className={styles.columnTitle}>
                      {STATUS_LABELS[status]} <span className={styles.count}>{all.length}</span>
                      {status === 'terminada' && all.length > 0 && (
                        <button
                          type="button"
                          className={styles.clear}
                          onClick={() => classroom.archive(all.map((t) => t.id))}
                        >
                          Borrar todas
                        </button>
                      )}
                    </h3>
                    {folded && all.length > tasks.length && (
                      <button
                        type="button"
                        className={styles.moreDone}
                        onClick={() => setShowAllDone((ids) => [...ids, provider.id])}
                      >
                        Ver {all.length - tasks.length} más
                      </button>
                    )}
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
  showProvider = false,
}: {
  task: Task;
  state: ClassroomState;
  classroom: Classroom;
  onReview: ((taskId: string) => void) | undefined;
  /** Fuera de la sección de su IA, la ficha dice para qué IA es. */
  showProvider?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [condition, setCondition] = useState('');
  const reviewable = task.status === 'en_revision' && onReview !== undefined;
  const worker = state.agents.find((a) => a.id === (task.agentId ?? task.assignedAgentId));
  const provider = state.providers.find((p) => p.id === (worker?.providerId ?? task.providerId));
  const tokens = task.usage
    ? task.usage.inputTokens + task.usage.cachedTokens + task.usage.outputTokens
    : null;

  return (
    <article
      className={styles.card}
      data-testid={`tarea-${task.id}`}
      data-status={task.status}
      data-clicable={reviewable || undefined}
      data-abierta={open || undefined}
      title={reviewable ? 'Ir a la revisión' : undefined}
      onClick={(event) => {
        // Los botones de la ficha hacen lo suyo; el resto de la ficha lleva a la revisión.
        if (!reviewable || (event.target as HTMLElement).closest('button')) return;
        onReview(task.id);
      }}
    >
      <header className={styles.cardHead}>
        <span className={styles.cardTitle}>
          <strong>{task.id}</strong> {task.title}
        </span>
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={open}
          aria-label={open ? `Plegar ${task.id}` : `Ver detalles de ${task.id}`}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? '▾' : '▸'}
        </button>
      </header>

      <p className={styles.line}>
        {showProvider && provider && `${provider.name} · `}
        {worker ? (
          <>
            <Avatar animal={worker.animal} size={16} /> {worker.name}
          </>
        ) : (
          'El primero libre'
        )}
        {' · '}
        {taskEffort(task)}
        {tokens !== null && ` · ${formatTokens(tokens)}`}
      </p>
      {task.status === 'programada' && (task.scheduledAt !== null || task.dependsOn.length > 0) && (
        <p className={styles.when} data-testid={`cuando-${task.id}`}>
          {task.scheduledAt !== null && timeFormat.format(task.scheduledAt)}
          {task.scheduledAt !== null && task.dependsOn.length > 0 && ' · '}
          {task.dependsOn.length > 0 && `Se activará ${waitLabel(task.dependsOn)}`}
        </p>
      )}
      {task.interruption === 'esperando' ? (
        <InterruptedBox
          task={task}
          onResume={classroom.resumeInterrupted}
          onAbandon={classroom.abandonInterrupted}
          compact
        />
      ) : task.permission?.state === 'pendiente' ? (
        <PermissionBox task={task} onAnswer={classroom.answerPermission} compact />
      ) : (
        <>
          {task.waitingReason && <p className={styles.waiting}>Espera: {task.waitingReason}</p>}
          {task.failure && task.denied && task.status === 'idea' ? (
            <>
              <p className={styles.denied}>Permiso denegado</p>
              <p className={styles.waiting}>{task.failure}</p>
            </>
          ) : (
            task.failure && <p className={styles.waiting}>Falló: {task.failure}</p>
          )}
          {task.denied && task.status === 'en_revision' && (
            <p className={styles.waiting}>Se le denegó: {task.denied}. Siguió sin ello.</p>
          )}
        </>
      )}
      {task.status === 'en_marcha' && task.interruption !== 'esperando' && (
        <progress className={styles.progress} max={100} value={task.progress} />
      )}

      {open && (
        <div className={styles.details}>
          {task.description && <p className={styles.description}>{task.description}</p>}
          {task.doneWhen && <p className={styles.description}>Terminada cuando: {task.doneWhen}</p>}
          {task.limits && <p className={styles.description}>Límites: {task.limits}</p>}
          <ul className={styles.meta}>
            <li>Zona: {task.zone}</li>
            {worker && (
              <li>
                {agentLabel(
                  worker,
                  provider?.name,
                  classroom.real.clis,
                  task.model,
                  null,
                  taskEffort(task),
                )}
              </li>
            )}
            {task.dependsOn.length > 0 && <li>Depende de: {task.dependsOn.join(', ')}</li>}
            {task.branch && <li className={styles.branch}>{task.branch}</li>}
          </ul>
        </div>
      )}

      {task.status === 'idea' && (
        <div className={styles.cardActions}>
          <button type="button" onClick={() => classroom.activateIdea(task.id)}>
            {task.failure ? 'Reintentar' : 'A la pizarra →'}
          </button>
          {/* Una tarea real que no salió se puede tirar: se borran su carpeta y su rama. */}
          {task.real && task.failure && (
            <button type="button" onClick={() => classroom.discard(task.id)}>
              Descartar
            </button>
          )}
          {task.failure && (
            <button type="button" aria-expanded={retrying} onClick={() => setRetrying((r) => !r)}>
              Reintentar con otra condición
            </button>
          )}
        </div>
      )}
      {task.status === 'idea' && task.failure && retrying && (
        <form
          className={styles.retry}
          onSubmit={(event) => {
            event.preventDefault();
            if (!condition.trim()) return;
            classroom.retryWith(task.id, condition.trim());
            setCondition('');
            setRetrying(false);
          }}
        >
          <textarea
            value={condition}
            maxLength={500}
            rows={2}
            placeholder="La condición nueva, p. ej. «sin instalar nada: usa lo que ya hay»"
            aria-label="Condición nueva para reintentar"
            onChange={(event) => setCondition(event.target.value)}
          />
          <button type="submit" disabled={!condition.trim()}>
            Reintentar así
          </button>
        </form>
      )}
      {task.status === 'en_revision' && (
        <div className={styles.cardActions}>
          {reviewable && (
            <button type="button" onClick={() => onReview(task.id)}>
              Revisar →
            </button>
          )}
          {/* Una entrega real se aprueba viendo su diff, en la revisión. */}
          {!task.real && (
            <button type="button" onClick={() => classroom.approve(task.id)}>
              Aprobar
            </button>
          )}
        </div>
      )}
      {task.status === 'terminada' && (
        <button
          type="button"
          className={styles.remove}
          onClick={() => classroom.archive([task.id])}
          aria-label={`Borrar ${task.id} de la pizarra`}
        >
          Borrar
        </button>
      )}
    </article>
  );
}
