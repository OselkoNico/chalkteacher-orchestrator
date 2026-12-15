import { boardStatus } from '../core/engine';
import { useState } from 'react';
import { Avatar } from './Avatar';
import { TASK_STATUSES, STATUS_LABELS, type ClassroomState, type Task } from '../core/types';
import type { Classroom } from '../useClassroom';
import { agentLabel, formatTokens, taskEffort } from '../core/live';
import { InterruptedBox } from './InterruptedBox';
import { PermissionBox } from './PermissionBox';
import { waitLabel } from '../core/teacherBrain';
import styles from './Blackboard.module.css';
import { t } from '../i18n';
import { studentName } from '../core/avatars';
import { cronLabel } from '../core/cron';
import type { Automation } from '../core/automations';

const s = t.blackboard;

/** Terminadas que se ven sin desplegar en cada sección. */
const DONE_VISIBLE = 2;

const timeFormat = new Intl.DateTimeFormat(t.locale, {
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
  const { state } = classroom;
  const [showAllDone, setShowAllDone] = useState<string[]>([]);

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
            <section className={styles.tray} aria-label={s.ideas} data-testid="baul-ideas">
              <h2 className={styles.trayTitle}>
                {s.ideas} <span className={styles.count}>{ideas.length}</span>
                <small>{s.ideasHint}</small>
              </h2>
              <div className={styles.trayCards}>
                {ideas.length === 0 && <p className={styles.empty}>{s.emptyIdeas}</p>}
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
            <section className={styles.tray} aria-label={s.scheduled} data-testid="programadas">
              <h2 className={styles.trayTitle}>
                {s.scheduled} <span className={styles.count}>{scheduled.length}</span>
                <small>{s.scheduledHint}</small>
              </h2>
              <div className={styles.trayCards}>
                {scheduled.length === 0 && <p className={styles.empty}>{s.emptyScheduled}</p>}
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
              <h2 className={`${styles.trayTitle} ${styles.secondTray}`}>
                {s.automations} <span className={styles.count}>{state.automations.length}</span>
                <small>{s.automationsHint}</small>
              </h2>
              <div className={styles.trayCards} data-testid="automatizaciones">
                {state.automations.length === 0 && (
                  <p className={styles.empty}>{s.emptyAutomations}</p>
                )}
                {state.automations.map((automation) => (
                  <AutomationCard
                    key={automation.id}
                    automation={automation}
                    state={state}
                    classroom={classroom}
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
            aria-label={s.section(provider.name)}
            data-testid={`seccion-${provider.id}`}
          >
            <h2 className={styles.sectionTitle}>
              {provider.name}
              <small>
                {state.agents
                  .filter((a) => a.providerId === provider.id)
                  .map((a) => studentName(a))
                  .join(' · ') || s.noStudentsYet}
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
                          {s.clearAll}
                        </button>
                      )}
                    </h3>
                    {folded && all.length > tasks.length && (
                      <button
                        type="button"
                        className={styles.moreDone}
                        onClick={() => setShowAllDone((ids) => [...ids, provider.id])}
                      >
                        {s.showMore(all.length - tasks.length)}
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
          {s.today(count('en_marcha'), count('en_revision'), count('bloqueada'))}
        </p>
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
      title={reviewable ? s.goToReview : undefined}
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
          aria-label={open ? s.fold(task.id) : s.showDetails(task.id)}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? '▾' : '▸'}
        </button>
      </header>

      <p className={styles.line}>
        {showProvider && provider && `${provider.name} · `}
        {worker ? (
          <>
            <Avatar animal={worker.animal} size={16} /> {studentName(worker)}
          </>
        ) : (
          s.firstFree
        )}
        {' · '}
        {s.level(task.budget)}
        {tokens !== null && ` · ${formatTokens(tokens)}`}
      </p>
      {task.status === 'programada' && (task.scheduledAt !== null || task.dependsOn.length > 0) && (
        <p className={styles.when} data-testid={`cuando-${task.id}`}>
          {task.scheduledAt !== null && timeFormat.format(task.scheduledAt)}
          {task.scheduledAt !== null && task.dependsOn.length > 0 && ' · '}
          {task.dependsOn.length > 0 && s.willStart(waitLabel(task.dependsOn))}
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
          {task.waitingReason && (
            <p className={styles.waiting}>{s.waitingFor(task.waitingReason)}</p>
          )}
          {task.failure && task.denied && task.status === 'idea' ? (
            <>
              <p className={styles.denied}>{s.permissionDenied}</p>
              <p className={styles.waiting}>{task.failure}</p>
            </>
          ) : (
            task.failure && <p className={styles.waiting}>{s.failed(task.failure)}</p>
          )}
          {task.denied && task.status === 'en_revision' && (
            <p className={styles.waiting}>{s.deniedButContinued(task.denied)}</p>
          )}
        </>
      )}
      {task.status === 'en_marcha' && task.interruption !== 'esperando' && (
        <progress className={styles.progress} max={100} value={task.progress} />
      )}

      {open && (
        <div className={styles.details}>
          {task.description && <p className={styles.description}>{task.description}</p>}
          {task.doneWhen && <p className={styles.description}>{s.doneWhen(task.doneWhen)}</p>}
          {task.limits && <p className={styles.description}>{s.limits(task.limits)}</p>}
          <ul className={styles.meta}>
            <li>{s.zone(task.zone)}</li>
            {task.automationId && <li>↻ {s.fromAutomation(task.automationId)}</li>}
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
            {task.dependsOn.length > 0 && <li>{s.dependsOn(task.dependsOn.join(', '))}</li>}
            {task.branch && <li className={styles.branch}>{task.branch}</li>}
          </ul>
        </div>
      )}

      {task.status === 'idea' && (
        <div className={styles.cardActions}>
          <button type="button" onClick={() => classroom.activateIdea(task.id)}>
            {task.failure ? s.retry : s.toBoard}
          </button>
          {/* Una tarea que no salió se puede tirar: se borran su carpeta y su rama. */}
          {task.failure && (
            <button type="button" onClick={() => classroom.discard(task.id)}>
              {s.discard}
            </button>
          )}
          {task.failure && (
            <button type="button" aria-expanded={retrying} onClick={() => setRetrying((r) => !r)}>
              {s.retryWithCondition}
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
            placeholder={s.conditionPlaceholder}
            aria-label={s.conditionLabel}
            onChange={(event) => setCondition(event.target.value)}
          />
          <button type="submit" disabled={!condition.trim()}>
            {s.retryLikeThis}
          </button>
        </form>
      )}
      {task.status === 'en_revision' && (
        <div className={styles.cardActions}>
          {reviewable && (
            <button type="button" onClick={() => onReview(task.id)}>
              {s.review}
            </button>
          )}
          {/* Una entrega se aprueba viendo su diff, en la revisión. */}
        </div>
      )}
      {task.status === 'terminada' && (
        <button
          type="button"
          className={styles.remove}
          onClick={() => classroom.archive([task.id])}
          aria-label={s.removeLabel(task.id)}
        >
          {s.remove}
        </button>
      )}
    </article>
  );
}

const whenFormat = new Intl.DateTimeFormat(t.locale, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

/** Una automatización en la bandeja de programadas: su horario, cuántas lleva y sus botones. */
function AutomationCard({
  automation,
  state,
  classroom,
}: {
  automation: Automation;
  state: ClassroomState;
  classroom: Classroom;
}) {
  const [confirming, setConfirming] = useState(false);
  const { template } = automation;
  const provider = state.providers.find((p) => p.id === template.providerId);
  const agent = state.agents.find((a) => a.id === template.assignedAgentId);
  const next = !automation.enabled
    ? s.paused
    : automation.nextRunAt === null
      ? s.neverAgain
      : s.nextRun(whenFormat.format(automation.nextRunAt));
  const facts = [
    s.runs(automation.runs),
    automation.skipped > 0 ? s.skipped(automation.skipped) : null,
    automation.lastTaskId ? s.lastTask(automation.lastTaskId) : null,
  ].filter(Boolean);
  return (
    <article
      className={styles.card}
      data-testid={`automatizacion-${automation.id}`}
      data-paused={automation.enabled ? undefined : true}
    >
      <header className={styles.cardHead}>
        <span className={styles.cardTitle}>
          <strong>{automation.id}</strong> {template.title}
        </span>
      </header>
      <p className={styles.when}>↻ {cronLabel(automation.cron)}</p>
      <ul className={styles.meta}>
        <li>{next}</li>
        <li>
          {provider?.name ?? template.providerId}
          {agent ? ` · ${studentName(agent)}` : ''}
        </li>
        <li>{facts.join(' · ')}</li>
      </ul>
      <div className={styles.cardActions}>
        <button
          type="button"
          onClick={() => classroom.toggleAutomation(automation.id, !automation.enabled)}
        >
          {automation.enabled ? s.pause : s.resume}
        </button>
        <button
          type="button"
          title={s.runNowHint}
          onClick={() => classroom.runAutomation(automation.id)}
        >
          {s.runNow}
        </button>
        <button
          type="button"
          className={styles.remove}
          onClick={() => {
            if (confirming) classroom.deleteAutomation(automation.id);
            else setConfirming(true);
          }}
          onBlur={() => setConfirming(false)}
        >
          {confirming ? s.confirmDelete : s.deleteAutomation}
        </button>
      </div>
    </article>
  );
}
