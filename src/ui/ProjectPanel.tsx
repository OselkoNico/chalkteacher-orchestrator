import { useEffect, useState, type ReactNode } from 'react';
import { Avatar } from './Avatar';
import { agentLabel, formatTokens, taskEffort } from '../core/live';
import { Markdown } from './Markdown';
import { PermissionBox } from './PermissionBox';
import { PermissionSettings, RuleProposals } from './PermissionSettings';
import type { PolicyHandlers } from '../useClassroom';
import { touchesGuard } from '../core/blacklist';
import { checksSummary, PHASE_LABELS, taskPhase } from '../core/delivery';
import type { Approval, RealAgents } from '../useRealAgents';
import type { Agent, ClassroomState, Task } from '../core/types';
import { ActionLog } from './ActionLog';
import { portUrl } from '../core/browser';
import styles from './ProjectPanel.module.css';
import { t } from '../i18n';
import { TeacherTerminal } from './TeacherTerminal';
import { studentName } from '../core/avatars';
import { taskDoer } from '../core/engine';
import { ReviewDiff, type NewComment } from './ReviewDiff';
import { usePorts } from '../useSystem';
import { commentPlace, currentCheckpoint, type Checkpoint } from '../core/review';

const s = t.projectPanel;

interface Props {
  state: ClassroomState;
  selectedAgentId: string | null;
  onApprove: (taskId: string) => void;
  onAnswerPermission: (taskId: string, allow: boolean, instruction?: string) => void;
  /** «Pedir cambios»: vuelve al mismo alumno, en su carpeta y su sesión. */
  onRequestChanges?: (taskId: string, feedback: string) => void;
  /** «Descartar»: si es real, se borran su carpeta (worktree) y su rama. */
  onDiscard?: (taskId: string) => void;
  /** Comentarios por línea y puntos de control de una entrega. Sin ellos, solo se mira. */
  review?: ReviewHandlers | undefined;
  real: RealAgents;
  /** Nivel de permisos y reglas. Sin él no se enseñan. */
  policy?: PolicyHandlers | undefined;
  /** Una revisión que enseñar: abre la pestaña Revisar y la lleva a la vista. */
  focus?: { taskId: string; at: number } | null;
  /** Abre el archivo en la columna central (de tu copia o de la carpeta de una tarea). */
  onOpenFile?: (file: {
    path: string;
    taskId: string | null;
    branch: string | null;
    owner: string | null;
  }) => void;
  /** Abre una dirección en el navegador de la app. Sin él, los puertos se abren fuera. */
  onBrowse?: (url: string) => void;
  /** El archivo abierto ahora en el centro, para marcarlo en la lista. */
  openPath?: { path: string; taskId: string | null } | null;
}

export interface ReviewHandlers {
  addComment: (taskId: string, comment: NewComment) => void;
  removeComment: (taskId: string, commentId: string) => void;
  restore: (taskId: string, sha: string) => Promise<void>;
}

interface FileRow {
  path: string;
  /** Alumno con cambios sin aprobar en él: trabajando o ya entregados. */
  touchingAgent: Agent | undefined;
  /** Tarea de esos cambios y si ya la entregó (sigue marcada hasta aprobar o descartar). */
  touchingTask: { id: string; delivered: boolean } | null;
  /** Ya cambiado en una tarea entregada o terminada. */
  changed: boolean;
  /** Tarea real con sus cambios: en su carpeta (sin aprobar) o en su rama (aprobada). */
  taskId: string | null;
  branch: string | null;
  /** «Mapache · T3»: quién lo cambió en esa tarea. */
  owner: string | null;
  /** Con cambios sin confirmar en tu copia de trabajo. */
  modified: boolean;
}

type Tab = 'revisar' | 'proyecto' | 'historial' | 'terminal';

/** Entradas del historial que se ven sin desplegar. */
const RECENT_LOG = 12;

/**
 * Columna derecha, en tres pestañas: lo que hay que revisar (con lo que está
 * en marcha), los archivos del proyecto y el historial. Si hay un alumno
 * elegido a la izquierda, se ve solo su trabajo; el historial es siempre el de
 * toda la clase. Lo que pide tu visto bueno sale aquí con todo detalle; en el
 * chat del profesor sale como una tarjeta pequeña con los mismos botones.
 */
export function ProjectPanel({
  state,
  selectedAgentId,
  onApprove,
  onAnswerPermission,
  onRequestChanges,
  onDiscard,
  review: handlers,
  real,
  policy,
  focus = null,
  onOpenFile,
  onBrowse,
  openPath = null,
}: Props) {
  const [tab, setTab] = useState<Tab>('revisar');
  // Al pedir una revisión desde la pizarra se vuelve a Revisar, aunque estuvieras en otra pestaña.
  const [seenFocus, setSeenFocus] = useState(focus);
  if (focus !== seenFocus) {
    setSeenFocus(focus);
    if (focus) setTab('revisar');
  }
  useEffect(() => {
    if (!focus) return;
    const item = document.querySelector<HTMLElement>(`[data-testid="revision-${focus.taskId}"]`);
    if (!item) return;
    item.scrollIntoView({ block: 'start', behavior: 'smooth' });
    item.querySelector('details')?.setAttribute('open', '');
    item.dataset['resaltada'] = 'true';
    const timer = window.setTimeout(() => delete item.dataset['resaltada'], 1600);
    return () => window.clearTimeout(timer);
  }, [focus]);
  const [showAllLog, setShowAllLog] = useState(false);
  const selected = state.agents.find((a) => a.id === selectedAgentId);
  const mine = (task: Task) => selected === undefined || task.agentId === selected.id;

  const running = state.tasks.filter((t) => t.status === 'en_marcha' && mine(t));
  const review = state.tasks.filter((t) => t.status === 'en_revision' && mine(t));
  const asking = state.tasks.filter((t) => t.permission?.state === 'pendiente' && mine(t));
  // Solo cuentan los archivos de las tareas que ya ha cogido un alumno.
  const taskFiles = projectFiles(
    state,
    state.tasks.filter((t) => mine(t) && t.agentId !== null),
  );
  // Con el repositorio elegido, sus archivos de verdad, marcados si una tarea los toca.
  const files = real.repoFiles
    ? mergeRepoFiles(real.repoFiles, taskFiles, selected !== undefined)
    : taskFiles;
  const hidden = real.repoFiles ? real.repoFiles.total - real.repoFiles.files.length : 0;

  const tabs: { id: Tab; label: string; badge?: number }[] = [
    {
      id: 'revisar',
      label: s.tabs.review,
      badge: review.length + asking.length + state.permissions.proposals.length,
    },
    { id: 'proyecto', label: s.tabs.project },
    { id: 'historial', label: s.tabs.history },
    // La terminal del profesor, en tu repositorio: solo en la app con proyecto.
    ...(real.available && real.repo ? [{ id: 'terminal' as const, label: s.tabs.terminal }] : []),
  ];

  return (
    <aside className={styles.panel} aria-label={s.label}>
      <div className={styles.tabs} role="tablist" aria-label={s.tabsLabel}>
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`pestana-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            className={styles.tab}
            onClick={() => setTab(t.id)}
          >
            {t.label}
            {t.badge !== undefined && t.badge > 0 && (
              <span className={styles.badge}>{t.badge}</span>
            )}
          </button>
        ))}
      </div>

      {tab === 'terminal' ? (
        <div
          className={styles.terminal}
          role="tabpanel"
          id="panel-terminal"
          aria-labelledby="pestana-terminal"
        >
          <TeacherTerminal />
        </div>
      ) : (
        <div
          className={styles.body}
          role="tabpanel"
          id={`panel-${tab}`}
          aria-labelledby={`pestana-${tab}`}
        >
          {selected && (
            <p className={styles.filter}>
              <Avatar animal={selected.animal} size={20} /> Solo el trabajo de {selected.name}
            </p>
          )}

          {tab === 'revisar' && (
            <>
              {real.approvals.map((approval) => (
                <ApprovalNotice
                  key={approval.taskId}
                  approval={approval}
                  task={state.tasks.find((t) => t.id === approval.taskId)}
                  onClose={() => real.dismissApproval(approval.taskId)}
                />
              ))}
              {policy && <RuleProposals policy={state.permissions} handlers={policy} />}
              {asking.length > 0 && (
                <section aria-label={s.permissions} data-testid="panel-permisos">
                  <h3 className={styles.heading}>{s.asking}</h3>
                  {asking.map((task) => (
                    <div key={task.id} className={styles.asking}>
                      <p className={styles.askingHead}>
                        <Avatar animal={taskDoer(state, task)?.animal ?? ''} size={20} />{' '}
                        <strong>{task.id}</strong> {task.title}
                      </p>
                      <PermissionBox task={task} onAnswer={onAnswerPermission} />
                    </div>
                  ))}
                </section>
              )}
              <section aria-label={s.toReview} data-testid="panel-revision">
                {review.length === 0 && <p className={styles.empty}>{s.nothingToReview}</p>}
                {review.map((task) => (
                  <ReviewItem
                    key={task.id}
                    task={task}
                    state={state}
                    onApprove={onApprove}
                    onRequestChanges={onRequestChanges}
                    onDiscard={onDiscard}
                    review={handlers}
                    real={real}
                  />
                ))}
              </section>
              <section aria-label={s.running}>
                <h3 className={styles.heading}>{s.running}</h3>
                {running.length === 0 && <p className={styles.empty}>{s.nobodyWorking}</p>}
                {running.map((task) => (
                  <TaskBlock key={task.id} task={task} state={state} />
                ))}
              </section>
            </>
          )}

          {tab === 'proyecto' && policy && (
            <PermissionSettings policy={state.permissions} handlers={policy} />
          )}
          {tab === 'proyecto' && real.available && <Ports state={state} onBrowse={onBrowse} />}
          {tab === 'proyecto' && (
            <section aria-label={s.filesLabel}>
              <h3 className={styles.heading}>
                {s.files}
                {real.repoFiles && ` · ${real.repoFiles.total}`}
              </h3>
              {real.available && !real.repo && <p className={styles.empty}>{s.chooseProject}</p>}
              {files.length === 0 ? (
                <p className={styles.empty}>
                  {selected && real.repoFiles ? s.noFilesTouched : s.noFilesInUse}
                </p>
              ) : (
                <ul className={styles.files} data-testid="archivos-proyecto">
                  {files.map((file) => {
                    const open = openPath?.path === file.path && openPath.taskId === file.taskId;
                    return (
                      <li
                        key={`${file.taskId ?? ''}:${file.path}`}
                        className={open ? `${styles.file} ${styles.fileOpen}` : styles.file}
                      >
                        {real.repoFiles && onOpenFile ? (
                          <button
                            type="button"
                            className={styles.pathButton}
                            title={
                              file.taskId
                                ? s.viewWithChanges(file.path, file.taskId)
                                : s.open(file.path)
                            }
                            aria-current={open ? 'true' : undefined}
                            onClick={() =>
                              onOpenFile({
                                path: file.path,
                                taskId: file.taskId,
                                branch: file.branch,
                                owner: file.owner,
                              })
                            }
                          >
                            {file.path}
                          </button>
                        ) : (
                          <span className={styles.path}>{file.path}</span>
                        )}
                        {file.touchingAgent ? (
                          <span
                            className={
                              file.touchingTask?.delivered ? styles.pendingMark : undefined
                            }
                            data-testid={`marca-${file.path}`}
                            title={
                              file.touchingTask?.delivered
                                ? s.changedUnapproved(
                                    studentName(file.touchingAgent),
                                    file.touchingTask.id,
                                  )
                                : s.touching(
                                    studentName(file.touchingAgent),
                                    file.touchingTask?.id ?? null,
                                  )
                            }
                          >
                            ✎ <Avatar animal={file.touchingAgent.animal} size={16} />
                            {file.touchingTask?.delivered && ` ${file.touchingTask.id}`}
                          </span>
                        ) : file.taskId ? (
                          <span
                            className={styles.changed}
                            title={s.changedIn(file.owner ?? file.taskId)}
                          >
                            ± {file.taskId}
                          </span>
                        ) : file.modified ? (
                          <span className={styles.modified} title={s.modified}>
                            M
                          </span>
                        ) : (
                          file.changed && (
                            <span className={styles.changed} title={s.changed}>
                              ✓
                            </span>
                          )
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {hidden > 0 && <p className={styles.empty}>{s.more(hidden)}</p>}
              {real.available && real.repo && <p className={styles.empty}>{s.branchNote}</p>}
            </section>
          )}

          {tab === 'historial' && (
            <section aria-label={s.history}>
              <h3 className={styles.heading}>{s.wholeClass}</h3>
              <ActionLog log={showAllLog ? state.log : state.log.slice(-RECENT_LOG)} />
              {state.log.length > RECENT_LOG && (
                <button
                  type="button"
                  className={styles.more}
                  onClick={() => setShowAllLog((v) => !v)}
                >
                  {showAllLog ? s.showRecent : s.showAll(state.log.length)}
                </button>
              )}
            </section>
          )}
        </div>
      )}
    </aside>
  );
}

function TaskBlock({
  task,
  state,
  children,
}: {
  task: Task;
  state: ClassroomState;
  children?: ReactNode;
}) {
  const doer = taskDoer(state, task);
  const phase = taskPhase(task);
  return (
    <article className={styles.task} data-testid={`panel-${task.id}`}>
      <header className={styles.taskHead}>
        {doer && <Avatar animal={doer.animal} size={20} />} <strong>{task.id}</strong> {task.title}
      </header>
      {task.request && (
        <blockquote className={styles.request} title={s.requestHint}>
          {task.request}
        </blockquote>
      )}
      {task.description && <p className={styles.description}>{task.description}</p>}
      {task.doneWhen && <p className={styles.description}>{s.doneWhen(task.doneWhen)}</p>}
      {task.limits && <p className={styles.description}>{s.limits(task.limits)}</p>}
      {task.branch && <p className={styles.branch}>{task.branch}</p>}
      <ul className={styles.diff}>
        {task.files.map((path) => (
          <li key={path} className={styles.touched}>
            ± {path}
          </li>
        ))}
      </ul>
      {task.status === 'en_marcha' && (
        <progress className={styles.progress} max={100} value={task.progress} />
      )}
      {phase && (
        <p className={styles.phase} data-testid={`fase-${task.id}`}>
          {s.isDoing(doer?.name, PHASE_LABELS[phase])}
        </p>
      )}
      {children}
    </article>
  );
}

/**
 * Una entrega para revisar, con el botón de aprobar siempre a mano. Si la hizo
 * un alumno real, enseña su resumen, sus tokens y sus cambios de verdad.
 */
function ReviewItem({
  task,
  state,
  onApprove,
  onRequestChanges,
  onDiscard,
  review,
  real,
}: {
  task: Task;
  state: ClassroomState;
  onApprove: (taskId: string) => void;
  onRequestChanges?: ((taskId: string, feedback: string) => void) | undefined;
  onDiscard?: ((taskId: string) => void) | undefined;
  review?: ReviewHandlers | undefined;
  real: RealAgents;
}) {
  const [asking, setAsking] = useState(false);
  const [feedback, setFeedback] = useState('');
  const agent = state.agents.find((a) => a.id === task.agentId);
  const doer = taskDoer(state, task);
  const provider = state.providers.find((p) => p.id === task.providerId);
  const onlyReport = task.changes.length === 0;
  const guardFiles = touchesGuard(task.changes.map((c) => c.path));
  const [patch, setPatch] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const comments = task.reviewComments;
  const error = real.taskErrors[task.id];
  // Con cambios en archivos, si probó o no es lo primero que conviene saber.
  const checks = !onlyReport || task.checks.length > 0 ? checksSummary(task.checks) : null;

  return (
    <div className={styles.review} data-testid={`revision-${task.id}`}>
      <details open>
        <summary className={styles.reviewHead}>
          {doer && <Avatar animal={doer.animal} size={20} />} <strong>{task.id}</strong>{' '}
          {task.title}
          <span className={styles.tag}>{s.inReview}</span>
        </summary>
        <div className={styles.task}>
          {agent && (
            <p className={styles.usage}>
              {agentLabel(agent, provider?.name, real.clis, task.model, null, taskEffort(task))}
            </p>
          )}
          {task.teacher && (
            <p className={styles.usage}>
              {task.teacher.name} ·{' '}
              {agentLabel(
                task,
                provider?.name,
                real.clis,
                task.model ?? task.teacher.model,
                null,
                taskEffort(task),
              )}
            </p>
          )}
          {onlyReport && <p className={styles.description}>{s.onlyReport}</p>}
          {checks && (
            <p
              className={styles.checks}
              data-tone={checks.tone}
              data-testid={`pruebas-${task.id}`}
              title={s.checksHint}
            >
              {checks.text}
            </p>
          )}
          {task.summary && <Markdown text={task.summary} onOpenFile={real.openFile} />}
          {!onlyReport && task.branch && <p className={styles.branch}>{task.branch}</p>}
          {task.denied && <p className={styles.description}>{s.deniedCheck(task.denied)}</p>}
          {guardFiles.length > 0 && (
            <p className={styles.guard} role="alert" data-testid={`toca-lista-negra-${task.id}`}>
              {s.touchesGuard(guardFiles.join(', '))}
            </p>
          )}
          <ul className={styles.diff}>
            {task.changes.map((change) => (
              <li key={change.path} className={styles.change}>
                <span className={styles.path}>{change.path}</span>
                <span className={styles.plus}>+{change.added}</span>
                <span className={styles.minus}>−{change.removed}</span>
              </li>
            ))}
          </ul>
          {task.usage && (
            <p className={styles.usage}>
              {s.tokens(
                formatTokens(task.usage.inputTokens + task.usage.cachedTokens),
                formatTokens(task.usage.cachedTokens),
                formatTokens(task.usage.outputTokens),
              )}
              {task.usage.costUsd !== null && s.estimatedCost(task.usage.costUsd.toFixed(2))}
            </p>
          )}
          {task.checkpoints.length > 1 && (
            <Checkpoints
              list={task.checkpoints}
              current={currentCheckpoint(task.checkpoints, task.restoredTo)}
              busy={restoring}
              onRestore={
                review
                  ? (sha) => {
                      setRestoring(true);
                      void review
                        .restore(task.id, sha)
                        // El diff abierto se vuelve a leer: la carpeta ya es otra.
                        .then(() => (patch === null ? null : real.patch(task.id)))
                        .then((next) => next !== null && setPatch(next))
                        .finally(() => setRestoring(false));
                    }
                  : undefined
              }
            />
          )}
          {patch !== null && (
            <ReviewDiff
              patch={patch}
              comments={comments}
              onAdd={review && doer ? (c) => review.addComment(task.id, c) : undefined}
              onRemove={review ? (id) => review.removeComment(task.id, id) : undefined}
            />
          )}
        </div>
      </details>
      {error && <p className={styles.error}>{error}</p>}
      <div className={styles.actions}>
        <button type="button" className={styles.approve} onClick={() => onApprove(task.id)}>
          {onlyReport ? s.approve : s.approveAndCommit}
        </button>
        {!onlyReport && (
          <button
            type="button"
            className={styles.more}
            onClick={() => {
              if (patch !== null) setPatch(null);
              else void real.patch(task.id).then(setPatch);
            }}
          >
            {patch === null ? s.showChanges : s.hideChanges}
          </button>
        )}
        {onRequestChanges && doer && (
          <button
            type="button"
            className={styles.more}
            aria-expanded={asking}
            onClick={() => setAsking((a) => !a)}
          >
            {comments.length > 0 ? s.requestChangesCount(comments.length) : s.requestChanges}
          </button>
        )}
        {onDiscard && (
          <button
            type="button"
            className={styles.more}
            title={s.discardHint}
            onClick={() => onDiscard(task.id)}
          >
            {s.discard}
          </button>
        )}
      </div>
      {/* Vuelve al mismo alumno, que sigue en su carpeta y su sesión con lo que le pidas. */}
      {asking && onRequestChanges && doer && (
        <form
          className={styles.changes}
          onSubmit={(event) => {
            event.preventDefault();
            if (!feedback.trim() && comments.length === 0) return;
            onRequestChanges(task.id, feedback.trim());
            setFeedback('');
            setAsking(false);
          }}
        >
          {comments.length > 0 && (
            <div className={styles.commentList} data-testid={`comentarios-${task.id}`}>
              <p>{s.commentsTitle(comments.length)}</p>
              <ul>
                {comments.map((c) => (
                  <li key={c.id}>
                    <code>{commentPlace(c)}</code> {c.text}
                    {review && (
                      <button
                        type="button"
                        aria-label={s.removeComment}
                        title={s.removeComment}
                        onClick={() => review.removeComment(task.id, c.id)}
                      >
                        ×
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <textarea
            value={feedback}
            maxLength={2000}
            rows={3}
            placeholder={
              comments.length > 0 ? s.feedbackOptional : s.feedbackPlaceholder(doer.name)
            }
            aria-label={s.feedbackLabel(doer.name)}
            onChange={(event) => setFeedback(event.target.value)}
          />
          <button
            type="submit"
            className={styles.approve}
            disabled={!feedback.trim() && comments.length === 0}
          >
            {s.sendBack(doer.name)}
          </button>
        </form>
      )}
    </div>
  );
}

/**
 * Las fotos de la carpeta en cada entrega, para volver a una. Lo de ahora
 * nunca se pierde: la app lo guarda como otro punto antes de volver.
 */
function Checkpoints({
  list,
  current,
  busy,
  onRestore,
}: {
  list: readonly Checkpoint[];
  current: Checkpoint | undefined;
  busy: boolean;
  onRestore?: ((sha: string) => void) | undefined;
}) {
  const time = (at: number) =>
    new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return (
    <div className={styles.checkpoints} data-testid="puntos-de-control">
      <p className={styles.checkpointsHead} title={s.checkpointsHint}>
        {s.checkpoints}
      </p>
      <ol>
        {list.map((point, i) => {
          const now = point.sha === current?.sha;
          return (
            <li key={point.sha} data-now={now || undefined}>
              <div className={styles.checkpointText}>
                <span className={styles.checkpointName}>
                  {i + 1} · {s.checkpointKind[point.kind]}
                </span>
                <span className={styles.checkpointMeta}>
                  <span className={styles.plus}>+{point.added}</span>{' '}
                  <span className={styles.minus}>−{point.removed}</span> ·{' '}
                  {s.checkpointFiles(point.files)} · {time(point.at)}
                </span>
              </div>
              {now ? (
                <span className={styles.tag}>{s.checkpointNow}</span>
              ) : (
                onRestore && (
                  <button
                    type="button"
                    className={styles.more}
                    disabled={busy}
                    title={s.restoreHint(i + 1)}
                    onClick={() => onRestore(point.sha)}
                  >
                    {s.restoreHere}
                  </button>
                )
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/**
 * Los puertos que escuchan programas de los alumnos o de tu terminal. Se
 * miran cada pocos segundos solo mientras esta lista está a la vista.
 */
function Ports({
  state,
  onBrowse,
}: {
  state: ClassroomState;
  onBrowse?: ((url: string) => void) | undefined;
}) {
  const { ports, error, open, stop } = usePorts(true);
  const owner = (taskId: string | null) => {
    if (taskId === null) return s.portOwnerTerminal;
    const doer = taskDoer(
      state,
      state.tasks.find((t) => t.id === taskId),
    );
    return doer ? `${doer.name} · ${taskId}` : taskId;
  };
  return (
    <section aria-label={s.ports} data-testid="puertos">
      <h3 className={styles.heading} title={s.portsHint}>
        {s.ports}
        {ports.length > 0 && ` · ${ports.length}`}
      </h3>
      {ports.length === 0 ? (
        <p className={styles.empty}>{s.noPorts}</p>
      ) : (
        <ul className={styles.ports}>
          {ports.map((port) => (
            <li key={`${port.pid}:${port.port}`} data-testid={`puerto-${port.port}`}>
              <code className={styles.portNumber}>:{port.port}</code>
              <span className={styles.portOwner}>
                {port.command} · {owner(port.taskId)}
              </span>
              <button
                type="button"
                className={styles.more}
                title={onBrowse ? s.openPortHint(port.port) : s.openPortOutside(port.port)}
                onClick={() => (onBrowse ? onBrowse(portUrl(port.port)) : open(port.port))}
              >
                {s.openPort}
              </button>
              {onBrowse && (
                <button
                  type="button"
                  className={styles.more}
                  title={s.openPortOutside(port.port)}
                  aria-label={s.openPortOutside(port.port)}
                  onClick={() => open(port.port)}
                >
                  ↗
                </button>
              )}
              <button
                type="button"
                className={styles.more}
                title={s.stopPortHint(port.command)}
                onClick={() => void stop(port.pid)}
              >
                {s.stopPort}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p className={styles.error}>{error}</p>}
    </section>
  );
}

/** Qué pasó al aprobar una entrega real y qué te queda por hacer a ti. */
function ApprovalNotice({
  approval,
  task,
  onClose,
}: {
  approval: Approval;
  task: Task | undefined;
  onClose: () => void;
}) {
  return (
    <div className={styles.approved} role="status" data-testid={`aprobada-${approval.taskId}`}>
      <p className={styles.approvedHead}>
        ✓ <strong>{approval.taskId}</strong> {task?.title ?? ''} {s.approved}
      </p>
      {approval.commit ? (
        <>
          <p className={styles.description}>
            {s.committedIn} <code>{approval.branch}</code> ({s.commit}{' '}
            <code>{approval.commit}</code>). {s.notMergedYet}
            {approval.base ? (
              <>
                {' '}
                {s.with} <code>{approval.base}</code>
              </>
            ) : null}
            .
          </p>
          <pre className={styles.command}>git merge {approval.branch}</pre>
          <p className={styles.description}>
            {s.orPush} <code>git push -u origin {approval.branch}</code>
          </p>
        </>
      ) : (
        <p className={styles.description}>{s.reportOnly}</p>
      )}
      <button type="button" className={styles.more} onClick={onClose}>
        {s.gotIt}
      </button>
    </div>
  );
}

/**
 * Los archivos reales del repositorio con las marcas de las tareas y de tu
 * copia de trabajo. Con un alumno elegido, solo los que ha tocado él. Los
 * archivos nuevos de una tarea sin aprobar también salen, aunque aún no
 * estén en tu copia.
 */
function mergeRepoFiles(
  repo: { files: string[]; changed: string[] },
  taskFiles: FileRow[],
  onlyTasks: boolean,
): FileRow[] {
  const modified = new Set(repo.changed);
  const inRepo = new Set(repo.files);
  const withMark = (row: FileRow) => ({ ...row, modified: modified.has(row.path) });
  if (onlyTasks) {
    return taskFiles
      .filter((row) => inRepo.has(row.path) || row.changed || row.taskId)
      .map(withMark);
  }
  const marks = new Map(taskFiles.map((row) => [row.path, row]));
  const rows = repo.files.map((path) =>
    withMark(
      marks.get(path) ?? {
        path,
        touchingAgent: undefined,
        touchingTask: null,
        changed: false,
        taskId: null,
        branch: null,
        owner: null,
        modified: false,
      },
    ),
  );
  const extra = taskFiles.filter((row) => row.taskId && !inRepo.has(row.path)).map(withMark);
  return [...rows, ...extra].sort((a, b) => a.path.localeCompare(b.path));
}

/** Los archivos que aparecen en estas tareas, sin repetir y ordenados. */
function projectFiles(state: ClassroomState, tasks: Task[]): FileRow[] {
  const rows = new Map<string, FileRow>();
  for (const task of tasks) {
    const touched = task.files;
    const agent = state.agents.find((a) => a.id === task.agentId);
    // Una tarea sin aprobar tiene su carpeta: ahí están sus cambios de verdad.
    const ownFolder = task.status === 'en_marcha' || task.status === 'en_revision';
    // Aprobada: la carpeta ya no está, pero sus cambios siguen en su rama hasta que la fusiones.
    const ownBranch = task.status === 'terminada' && task.branch !== null;
    const paths = new Set([...task.files, ...task.changes.map((c) => c.path)]);
    for (const path of paths) {
      const row = rows.get(path) ?? {
        path,
        touchingAgent: undefined,
        touchingTask: null,
        changed: false,
        taskId: null,
        branch: null,
        owner: null,
        modified: false,
      };
      // La marca dura hasta aprobar o descartar: entregada sigue siendo suya.
      const unapproved = task.status === 'en_marcha' || task.status === 'en_revision';
      if (
        unapproved &&
        !task.discarded &&
        touched.includes(path) &&
        // Si dos lo tienen, manda el que trabaja ahora.
        (row.touchingTask === null || row.touchingTask.delivered)
      ) {
        row.touchingAgent = agent;
        row.touchingTask = { id: task.id, delivered: task.status === 'en_revision' };
      }
      if (task.status === 'en_revision' || task.status === 'terminada') row.changed = true;
      if (ownFolder || (ownBranch && task.changes.some((c) => c.path === path))) {
        row.taskId = task.id;
        row.branch = task.branch;
        row.owner = agent ? `${studentName(agent)} · ${task.id}` : task.id;
      }
      rows.set(path, row);
    }
  }
  return [...rows.values()].sort((a, b) => a.path.localeCompare(b.path));
}
