import { Integration } from './Integration';
import { taskPhase, PHASE_LABELS } from '../core/delivery';
import { canWait } from '../core/coordination';
import { boardStatus, heldByAi } from '../core/engine';
import { useState } from 'react';
import { Avatar } from './Avatar';
import { TASK_STATUSES, STATUS_LABELS, type ClassroomState, type Task } from '../core/types';
import type { Classroom } from '../useClassroom';
import { agentLabel, formatTokens, signedOutClis, taskEffort } from '../core/live';
import { InterruptedBox } from './InterruptedBox';
import { PermissionLine } from './PermissionBox';
import { waitLabel } from '../core/teacherBrain';
import styles from './Blackboard.module.css';
import { t } from '../i18n';
import { studentName } from '../core/avatars';
import { Templates } from './Templates';
import { AutomationTemplateSchema, cronProblem } from '../core/automations';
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

/** En la pizarra no hay panel: el permiso se responde en «Pendientes», sin salir de ella. */
function openInbox(taskId: string) {
  window.dispatchEvent(new CustomEvent('chalk:inbox', { detail: taskId }));
}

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
  const prefix = 'board:' + classroom.real.repo;
  const [group, setGroup] = useState(() => Number(localStorage.getItem(prefix) ?? 0));
  const [target, setTarget] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [filter, setFilter] = useState(() => localStorage.getItem(prefix + ':q') ?? '');
  const visible = state.tasks
    .filter(
      (x) =>
        !x.archived &&
        BOARD_STATUSES.some((status) => status === boardStatus(x)) &&
        [x.id, x.title, x.zone, ...x.files].join(' ').toLowerCase().includes(filter.toLowerCase()),
    )
    .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  const [showAllDone, setShowAllDone] = useState<string[]>([]);

  function keyFor(x: Task) {
    return group === 1
      ? STATUS_LABELS[boardStatus(x)]
      : group === 2
        ? (x.teacher?.name ??
          state.agents.find((a) => a.id === (x.agentId ?? x.assignedAgentId))?.name ??
          t.free)
        : x.dependsOn.join(' + ') || '—';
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
            <section className={styles.tray} aria-label={s.ideas} data-testid="baul-ideas">
              <h2 className={styles.trayTitle}>
                {s.ideas} <span className={styles.count}>{ideas.length}</span>
                <small>{s.ideasHint}</small>
              </h2>
              <Templates key={prefix} classroom={classroom} />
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
    <div className={styles.boardWrap}>
      <div className={styles.boardTools}>
        <label>
          {t.groupBy}
          <select
            aria-label={t.groupBy}
            value={group}
            onChange={(e) => {
              setGroup(+e.target.value);
              localStorage.setItem(prefix, e.target.value);
            }}
          >
            {t.groups.map((x, i) => (
              <option value={i} key={x}>
                {x}
              </option>
            ))}
          </select>
        </label>
        {!searching && !filter ? (
          <button onClick={() => setSearching(true)}>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <circle cx="10" cy="10" r="7" />
              <path d="m15 15 6 6" />
            </svg>
            {t.searchBoard}
          </button>
        ) : (
          <>
            <input
              autoFocus={searching}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setFilter('');
                  setSearching(false);
                  localStorage.removeItem(prefix + ':q');
                }
              }}
              placeholder={t.filterBoard}
              aria-label={t.filterBoard}
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                localStorage.setItem(prefix + ':q', e.target.value);
              }}
            />
            <span>{visible.length}</span>
            <button
              aria-label={t.clearFilter}
              title={t.clearFilter}
              onClick={() => {
                setSearching(false);
                setFilter('');
                localStorage.removeItem(prefix + ':q');
              }}
            >
              ×
            </button>
          </>
        )}
      </div>
      <div className={styles.slate}>
        {filter && !visible.length && <p>{t.noMatches}</p>}
        {group === 3 && <DependencyMap tasks={state.tasks} target={target} focus={setTarget} />}
        {group !== 0
          ? [...new Set(visible.map(keyFor))].map((k) => (
              <section key={k}>
                <h2 className={styles.sectionTitle}>{k}</h2>
                <div className={styles.trayCards}>
                  {visible
                    .filter((x) => keyFor(x) === k)
                    .map((task) => (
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
            ))
          : state.providers.map((provider) => (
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
                    const all = visible.filter(
                      (t) =>
                        t.providerId === provider.id && boardStatus(t) === status && !t.archived,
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
  const [ideaProvider, setIdeaProvider] = useState(() =>
    state.providers.some((p) => p.id === task.providerId) ? task.providerId : '',
  );
  const phase = taskPhase(task);
  const reviewable = task.status === 'en_revision' && onReview !== undefined;
  const worker = state.agents.find((a) => a.id === (task.agentId ?? task.assignedAgentId));
  const provider = state.providers.find((p) => p.id === (worker?.providerId ?? task.providerId));
  const tokens = task.usage
    ? task.usage.inputTokens + task.usage.cachedTokens + task.usage.outputTokens
    : null;

  return (
    <article
      className={styles.card}
      draggable={['lista', 'bloqueada', 'idea', 'programada'].includes(task.status)}
      onDragStart={(e) => e.dataTransfer.setData('application/chalk-task', task.id)}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('application/chalk-task')) e.preventDefault();
      }}
      onDrop={(e) => {
        const id = e.dataTransfer.getData('application/chalk-task');
        if (id && id !== task.id) classroom.prioritize(id, (task.priority ?? 0) + 1);
      }}
      id={'card-' + task.id}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter') {
          if (reviewable) onReview(task.id);
          else setOpen((v) => !v);
        }
        if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault();
          classroom.prioritize(task.id, (task.priority ?? 0) + (e.key === 'ArrowUp' ? 1 : -1));
        }
      }}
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
        {task.priority ? ' · ↑' + task.priority : ''}
        {tokens !== null && ` · ${formatTokens(tokens)}`}
      </p>
      {open && ['lista', 'bloqueada', 'idea', 'programada'].includes(task.status) && (
        <select
          aria-label={t.waitTask}
          value=""
          onChange={(e) => classroom.wait(task.id, e.target.value)}
        >
          <option value="">{t.waitTask}</option>
          {state.tasks
            .filter((x) => !x.archived && x.status !== 'terminada' && canWait(state, task, x.id))
            .map((x) => (
              <option key={x.id} value={x.id}>
                {x.id} · {x.title}
              </option>
            ))}
        </select>
      )}
      {task.changes.length > 0 && (
        <small>
          +{task.changes.reduce((n, x) => n + x.added, 0)} −
          {task.changes.reduce((n, x) => n + x.removed, 0)} · {task.changes.length}{' '}
          {t.projectPanel.files}
        </small>
      )}
      {task.dependsOn.map((id) => (
        <button key={id} onClick={() => document.getElementById('card-' + id)?.focus()}>
          ← {id}
          {state.tasks.find((x) => x.id === id)?.discarded ? ' · ' + t.trash : ''}
        </button>
      ))}
      {open && ['idea', 'lista', 'bloqueada', 'programada'].includes(task.status) && (
        <label>
          {t.priority}{' '}
          <input
            type="number"
            style={{ width: 75 }}
            value={task.priority ?? 0}
            onChange={(e) => classroom.prioritize(task.id, +e.target.value)}
          />
        </label>
      )}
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
        <PermissionLine task={task} onOpen={openInbox} />
      ) : (
        <>
          {task.waitingReason && (
            <p className={styles.waiting}>{s.waitingFor(task.waitingReason)}</p>
          )}
          {heldByAi(
            state,
            task,
            classroom.limits.snapshot,
            classroom.limits.now,
            signedOutClis(classroom.real.clis),
          ) && (
            <div className={styles.cardActions}>
              <button
                type="button"
                title={
                  signedOutClis(classroom.real.clis).some((id) => id === task.providerId)
                    ? s.startSignedOutHint
                    : s.startAnywayHint
                }
                onClick={() => classroom.ignoreLimit(task.id)}
              >
                {s.startAnyway}
              </button>
            </div>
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
        <span>
          {phase && PHASE_LABELS[phase]} · {task.files.length} ±
        </span>
      )}

      {open && (
        <div className={styles.details}>
          <time dateTime={new Date(task.createdAt).toISOString()}>
            {whenFormat.format(task.createdAt)}
          </time>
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
          {!task.failure && (
            <select
              aria-label={s.chooseAi}
              title={s.chooseAi}
              value={ideaProvider}
              onChange={(e) => setIdeaProvider(e.target.value)}
            >
              {!ideaProvider && <option value="">{s.noAiYet}</option>}
              {state.providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            disabled={!task.failure && !ideaProvider}
            onClick={() => classroom.activateIdea(task.id, ideaProvider || undefined)}
          >
            {task.failure ? s.retry : s.toBoard}
          </button>
          <button type="button" onClick={() => classroom.discard(task.id)}>
            {s.discard}
          </button>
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
      {task.status === 'terminada' && task.approval?.commit && classroom.real.repo && (
        <Integration task={task} repo={classroom.real.repo} />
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
  const [cron, setCron] = useState(automation.cron);
  const { template } = automation;
  const [message, setMessage] = useState('');
  const history = state.tasks.filter((x) => x.automationId === automation.id).reverse();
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
      <details>
        <summary>{t.repeatEdit}</summary>
        <form
          className={styles.rule}
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const data = AutomationTemplateSchema.safeParse({
              ...template,
              ...Object.fromEntries(form),
              gate: form.has('gate'),
              request: form.get('request') || null,
              files: String(form.get('files') ?? '')
                .split(/[,\s]+/)
                .filter(Boolean),
            });
            const problem = cronProblem(cron, Date.now());
            if (!data.success || problem) {
              setMessage(problem ?? t.loadFailed);
              return;
            }
            if ((event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'copy') {
              if (state.automations.length >= 20) {
                setMessage('Max 20');
                return;
              }
              classroom.schedule(data.data, cron);
              setMessage(t.duplicate + ' ✓');
            } else {
              classroom.reschedule(automation.id, cron, data.data);
              setMessage(t.saveRule + ' ✓');
            }
          }}
        >
          <label>
            cron
            <input
              required
              aria-label="cron"
              value={cron}
              onChange={(e) => setCron(e.target.value)}
            />
          </label>
          {(
            ['title', 'description', 'request', 'doneWhen', 'limits', 'zone', 'files'] as const
          ).map((field, i) => (
            <label key={field}>
              {t.fields[i]}
              <textarea
                name={field}
                rows={2}
                defaultValue={
                  field === 'files' ? template.files.join(', ') : (template[field] ?? '')
                }
              />
            </label>
          ))}
          <label>
            {t.groups[0]}
            <select name="providerId" defaultValue={template.providerId}>
              {state.providers.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t.levelName}
            <select name="budget" defaultValue={template.budget}>
              {(['bajo', 'medio', 'alto'] as const).map((x) => (
                <option key={x} value={x}>
                  {s.level(x)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input type="checkbox" name="gate" defaultChecked={template.gate} />
            {t.fields[7]}
          </label>
          <p>{t.quotaNote}</p>
          <button value="save">{t.saveRule}</button>
          <button value="copy">{t.duplicate}</button>
          <output>{message}</output>
        </form>
      </details>
      {history.length > 0 && (
        <details className={styles.runs}>
          <summary>
            {t.runHistory} · {history.length}
          </summary>
          {history.map((x) => (
            <p key={x.id}>
              <strong>{x.id}</strong> · {whenFormat.format(x.createdAt)} · {STATUS_LABELS[x.status]}{' '}
              ·{' '}
              {x.startedAt && x.lastActivityAt && x.status !== 'en_marcha'
                ? Math.max(0, Math.round((x.lastActivityAt - x.startedAt) / 1000)) + ' s'
                : '—'}{' '}
              · {x.usage ? formatTokens(x.usage.inputTokens + x.usage.outputTokens) : '?'} tokens
            </p>
          ))}
        </details>
      )}
      <ul className={styles.meta}>
        <li>
          {next} · {Intl.DateTimeFormat().resolvedOptions().timeZone}
        </li>
        {automation.lastRunAt && (
          <li>
            {whenFormat.format(automation.lastRunAt)} ·{' '}
            {history[0] && STATUS_LABELS[history[0].status]}
          </li>
        )}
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

function DependencyMap({
  tasks,
  target,
  focus,
}: {
  tasks: Task[];
  target: string | null;
  focus: (id: string) => void;
}) {
  const linked = tasks.filter(
    (x) => x.dependsOn.length || tasks.some((y) => y.dependsOn.includes(x.id)),
  );
  const current = linked.find((x) => x.id === target) ?? linked[0];
  if (!current) return null;
  const follow = (id: string) => {
    focus(id);
    requestAnimationFrame(() => document.getElementById('chain-focus')?.focus());
  };
  const links = (ids: string[]) =>
    ids.map((id) => {
      const node = tasks.find((x) => x.id === id);
      return (
        <button key={id} disabled={!node} onClick={() => follow(id)}>
          {id} · {node ? (node.discarded ? t.trash : node.title) : t.noTask}
        </button>
      );
    });
  return (
    <nav aria-label={t.chain} className={styles.chain}>
      <div>
        {t.blockedBy}
        {links(current.dependsOn)}
      </div>
      <label>
        {t.chain}
        <select id="chain-focus" value={current.id} onChange={(e) => focus(e.target.value)}>
          {linked.map((x) => (
            <option key={x.id} value={x.id}>
              {x.id} · {x.title}
            </option>
          ))}
        </select>
        {current.discarded ? t.trash : STATUS_LABELS[current.status]}
      </label>
      <div>
        {t.unlocks}
        {links(linked.filter((x) => x.dependsOn.includes(current.id)).map((x) => x.id))}
      </div>
    </nav>
  );
}
