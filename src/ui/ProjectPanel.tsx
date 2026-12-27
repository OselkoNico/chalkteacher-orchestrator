import { useEffect, useState, type ReactNode } from 'react';
import { Integration } from './Integration';
import { VersionComparison } from './VersionComparison';
import { Avatar } from './Avatar';

import { ReviewItem } from './ReviewItem';
import { PermissionBox } from './PermissionBox';
import { PermissionSettings, RuleProposals } from './PermissionSettings';
import type { PolicyHandlers } from '../useClassroom';

import { checksSummary, PHASE_LABELS, taskPhase } from '../core/delivery';
import type { Approval, RealAgents } from '../useRealAgents';
import { mergeRepoFiles, projectFiles } from '../core/versions';
import type { ClassroomState, Task } from '../core/types';
import { ActionLog } from './ActionLog';
import { portUrl } from '../core/browser';
import styles from './ProjectPanel.module.css';
import { t } from '../i18n';
import { TeacherTerminal } from './TeacherTerminal';
import { studentName } from '../core/avatars';
import { taskDoer } from '../core/engine';
import { type NewComment } from './ReviewDiff';
import { usePorts } from '../useSystem';
import { currentCheckpoint } from '../core/review';

const s = t.projectPanel;

interface Props {
  onTask: (id: string) => void;
  expanded: string | null;
  onExpand: (id: string) => void;
  state: ClassroomState;
  selectedAgentId: string | null;
  onApprove: (taskId: string) => void;
  onAnswerPermission: (taskId: string, allow: boolean, instruction?: string) => void;
  /** «Pedir cambios»: vuelve al mismo alumno, en su carpeta y su sesión. */
  onRequestChanges?: (taskId: string, feedback: string) => void;
  /** «Descartar»: abre el diálogo de papelera. */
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
  opinion: (id: string, sha: string, cancel: boolean) => Promise<void>;
  addComment: (taskId: string, comment: NewComment) => void;
  removeComment: (taskId: string, commentId: string) => void;
  restore: (taskId: string, sha: string) => Promise<void>;
}

type Tab = 'revisar' | 'proyecto' | 'historial' | 'terminal';

/** Entradas del historial que se ven sin desplegar. */
const RECENT_LOG = 12;

/**
 * Columna derecha, en tres pestañas: lo que hay que revisar (con lo que está
 * en marcha), los archivos del proyecto y el historial. Si hay un alumno
 * elegido a la izquierda, se ve solo su trabajo; el historial es siempre el de
 * toda la clase. Lo que pide tu visto bueno sale aquí con todo detalle; en el
 * chat del profesor, un permiso es solo una línea que trae hasta aquí.
 */
export function ProjectPanel({
  expanded,
  onTask,
  onExpand,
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
  const [usedTerminal, setUsedTerminal] = useState(false);
  // Al pedir una revisión desde la pizarra se vuelve a Revisar, aunque estuvieras en otra pestaña.
  const [seenFocus, setSeenFocus] = useState(focus);
  if (focus !== seenFocus) {
    setSeenFocus(focus);
    if (focus) setTab('revisar');
  }
  useEffect(() => {
    if (!focus) return;
    const asked = document.querySelector<HTMLElement>(`[data-permiso="${focus.taskId}"]`);
    const item =
      asked ?? document.querySelector<HTMLElement>(`[data-testid="revision-${focus.taskId}"]`);
    if (!item) return;
    // Al permiso entero, no a «Aprobar»: que un Intro de más no lo conceda.
    asked?.focus({ preventScroll: true });
    item.scrollIntoView({ block: 'start', behavior: 'smooth' });
    item.querySelector('details')?.setAttribute('open', '');
    item.dataset['resaltada'] = 'true';
    const timer = window.setTimeout(() => delete item.dataset['resaltada'], 1600);
    return () => window.clearTimeout(timer);
  }, [focus]);
  const [chooser, choose] = useState<string | null>(null);
  const [showAllLog, setShowAllLog] = useState(false);
  const selected = state.agents.find((a) => a.id === selectedAgentId);
  const mine = (task: Task) => selected === undefined || task.agentId === selected.id;

  const running = state.tasks.filter((t) => t.status === 'en_marcha' && mine(t));
  const review = state.tasks.filter(
    (t) => t.status === 'en_revision' && mine(t) && (!expanded || t.id === expanded),
  );
  const asking = state.tasks.filter((t) => t.permission?.state === 'pendiente' && mine(t));
  // Solo cuentan los archivos de las tareas que ya ha cogido un alumno.
  const taskFiles =
    tab === 'proyecto'
      ? projectFiles(
          state,
          state.tasks.filter((t) => t.agentId !== null || t.teacher),
        )
      : [];
  // Con el repositorio elegido, sus archivos de verdad, marcados si una tarea los toca.
  const files =
    tab === 'proyecto' && real.repoFiles
      ? mergeRepoFiles(
          real.repoFiles,
          selected
            ? taskFiles.filter((row) =>
                row.origins.some((o) => state.tasks.some((x) => x.id === o.taskId && mine(x))),
              )
            : taskFiles,
          selected !== undefined,
        )
      : taskFiles;
  const [origin, byTask] = useState('');
  const [directoryOffset, turnPage] = useState(0);
  const [offset, setOffset] = useState(0);
  const [part, filter] = useState('');
  const [modified, onlyModified] = useState(false);
  const [tree, setTree] = useState(false);
  const [folder, enter] = useState('');
  const [recent, remember] = useState<string[]>([]);
  const matching = files.filter(
    (x) =>
      (!origin || x.origins.some((o) => o.taskId === origin)) &&
      (!modified || x.modified || x.taskId) &&
      x.path.toLowerCase().includes(part.toLowerCase()),
  );
  const filtered = tree
    ? matching.filter(
        (x) => x.path.startsWith(folder) && !x.path.slice(folder.length).includes('/'),
      )
    : matching;
  const dirs = tree
    ? [
        ...new Set(
          matching.flatMap((x) => {
            const rest = x.path.slice(folder.length);
            return x.path.startsWith(folder) && rest.includes('/')
              ? [folder + rest.split('/')[0] + '/']
              : [];
          }),
        ),
      ]
    : [];
  const chosen = files.find((x) => x.path === chooser);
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
            onClick={() => {
              setTab(t.id);
              if (t.id === 'terminal') setUsedTerminal(true);
            }}
          >
            {t.label}
            {t.badge !== undefined && t.badge > 0 && (
              <span className={styles.badge}>{t.badge}</span>
            )}
          </button>
        ))}
      </div>

      {usedTerminal && (
        <div
          className={styles.terminal}
          hidden={tab !== 'terminal'}
          role="tabpanel"
          id="panel-terminal"
          aria-labelledby="pestana-terminal"
        >
          <TeacherTerminal />
        </div>
      )}
      {tab !== 'terminal' && (
        <div
          className={styles.body}
          role="tabpanel"
          id={`panel-${tab}`}
          aria-labelledby={`pestana-${tab}`}
        >
          {selected && (
            <p className={styles.filter}>
              <Avatar animal={selected.animal} size={20} />{' '}
              {t.locale.startsWith('en') ? 'Work by' : 'Solo el trabajo de'} {selected.name}
            </p>
          )}

          {tab === 'historial' &&
            real.repo &&
            state.tasks
              .filter((x) => x.approval?.commit)
              .map((x) => <Integration key={x.id} task={x} repo={real.repo ?? ''} />)}
          {tab === 'revisar' && (
            <>
              {!expanded &&
                real.approvals.map((approval) => (
                  <ApprovalNotice
                    key={approval.taskId}
                    approval={approval}
                    task={state.tasks.find((t) => t.id === approval.taskId)}
                    repo={real.repo}
                    onClose={() => real.dismissApproval(approval.taskId)}
                  />
                ))}
              {!expanded && policy && (
                <RuleProposals policy={state.permissions} handlers={policy} />
              )}
              {!expanded && asking.length > 0 && (
                <section aria-label={s.permissions} data-testid="panel-permisos">
                  <h3 className={styles.heading}>{s.asking}</h3>
                  {asking.map((task) => (
                    <div
                      key={task.id}
                      className={styles.asking}
                      data-permiso={task.id}
                      tabIndex={-1}
                    >
                      <p className={styles.askingHead}>
                        <Avatar animal={taskDoer(state, task)?.animal ?? ''} size={20} />{' '}
                        <strong>{task.id}</strong> {task.title}
                      </p>
                      <PermissionBox task={task} onAnswer={onAnswerPermission} />
                    </div>
                  ))}
                </section>
              )}
              <section
                aria-label={s.toReview}
                data-testid="panel-revision"
                data-full={expanded ? '' : undefined}
              >
                {review.length === 0 && <p className={styles.empty}>{s.nothingToReview}</p>}
                {review.map((task) => (
                  <ReviewItem
                    expanded={task.id === expanded}
                    onExpand={onExpand}
                    key={
                      task.id + (currentCheckpoint(task.checkpoints, task.restoredTo)?.tree ?? '')
                    }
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
              <section hidden={!!expanded} aria-label={s.running}>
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
              {chosen && onOpenFile && (
                <dialog
                  ref={(el) => {
                    if (el && !el.open) el.showModal();
                  }}
                  onCancel={() => choose(null)}
                  aria-label={t.versions}
                >
                  <h3>
                    {t.versions} · {chosen.path}
                  </h3>
                  {chosen.origins.filter((o) => o.taskId).length > 1 && <p>{t.sharedPath}</p>}
                  {chosen.origins.map((o) => (
                    <p key={o.taskId ?? 'local'}>
                      <button
                        onClick={() => {
                          choose(null);
                          onOpenFile({
                            path: chosen.path,
                            taskId: o.taskId,
                            branch: o.branch,
                            owner: o.owner,
                          });
                        }}
                      >
                        {o.owner ?? t.localCopy} · {o.status} {o.branch}
                      </button>
                      {o.taskId && (
                        <button
                          onClick={() => {
                            choose(null);
                            if (o.taskId) onTask(o.taskId);
                          }}
                        >
                          {t.selectTask} {o.taskId}
                        </button>
                      )}
                    </p>
                  ))}
                  <VersionComparison
                    key={JSON.stringify(chosen.origins)}
                    row={chosen}
                    real={real}
                  />
                  <button onClick={() => choose(null)}>{t.cancelAction}</button>
                </dialog>
              )}
              <div className="fileFilters">
                <input
                  type="search"
                  aria-label={t.searchFile}
                  placeholder={t.searchFile}
                  value={part}
                  onChange={(e) => {
                    filter(e.target.value);
                    turnPage(0);
                    setOffset(0);
                  }}
                />
                <label>
                  <input
                    type="checkbox"
                    checked={modified}
                    onChange={(e) => {
                      onlyModified(e.target.checked);
                      turnPage(0);
                      setOffset(0);
                    }}
                  />
                  {s.modified}
                </label>
                {taskFiles.length > 0 && (
                  <select
                    aria-label={t.allTasks}
                    value={origin}
                    onChange={(e) => {
                      byTask(e.target.value);
                      turnPage(0);
                      setOffset(0);
                      enter('');
                    }}
                  >
                    <option value="">{t.allTasks}</option>
                    {[...new Set(taskFiles.flatMap((row) => row.origins.map((o) => o.taskId)))].map(
                      (id) => (
                        <option key={id} value={id ?? ''}>
                          {id}
                        </option>
                      ),
                    )}
                  </select>
                )}
              </div>
              <div className="tools">
                <button
                  aria-pressed={tree}
                  onClick={() => {
                    turnPage(0);
                    setTree(!tree);
                    enter('');
                    setOffset(0);
                  }}
                >
                  {t.tree}
                </button>
                {tree && (
                  <>
                    <button
                      onClick={() => {
                        turnPage(0);
                        enter(
                          folder.split('/').slice(0, -2).join('/') +
                            (folder.split('/').length > 2 ? '/' : ''),
                        );
                        setOffset(0);
                      }}
                    >
                      ↑ {folder || '/'}
                    </button>
                    {dirs.length > 100 && (
                      <div>
                        {t.directoryPage}{' '}
                        <button
                          disabled={!directoryOffset}
                          onClick={() => turnPage(directoryOffset - 100)}
                        >
                          ←
                        </button>
                        {directoryOffset + 1} / {dirs.length}
                        <button
                          disabled={directoryOffset + 100 >= dirs.length}
                          onClick={() => turnPage(directoryOffset + 100)}
                        >
                          →
                        </button>
                      </div>
                    )}
                    {dirs.slice(directoryOffset, directoryOffset + 100).map((dir) => (
                      <button
                        key={dir}
                        onClick={() => {
                          turnPage(0);
                          enter(dir);
                          setOffset(0);
                        }}
                      >
                        {dir.slice(folder.length)}
                      </button>
                    ))}
                  </>
                )}
                {recent.length > 0 && (
                  <details>
                    <summary>{t.recent}</summary>
                    {recent
                      .filter((path) => files.some((x) => x.path === path))
                      .map((path) => (
                        <button key={path} onClick={() => choose(path)}>
                          {path}
                        </button>
                      ))}
                  </details>
                )}
              </div>
              {filtered.length > 200 && (
                <div className="tools">
                  <button disabled={offset === 0} onClick={() => setOffset(offset - 200)}>
                    ←
                  </button>
                  {offset + 1} / {filtered.length}
                  <button
                    disabled={offset + 200 >= filtered.length}
                    onClick={() => setOffset(offset + 200)}
                  >
                    →
                  </button>
                </div>
              )}
              {filtered.length === 0 && !dirs.length ? (
                <p className={styles.empty}>
                  {selected && real.repoFiles ? s.noFilesTouched : s.noFilesInUse}
                </p>
              ) : (
                <ul className={styles.files} data-testid="archivos-proyecto">
                  {filtered.slice(offset, offset + 200).map((file) => {
                    const open =
                      openPath?.path === file.path &&
                      file.origins.some((o) => o.taskId === openPath.taskId);
                    return (
                      <li
                        key={`${file.taskId ?? ''}:${file.path}`}
                        className={open ? `${styles.file} ${styles.fileOpen}` : styles.file}
                      >
                        {real.repoFiles && onOpenFile ? (
                          <button
                            type="button"
                            className={styles.pathButton}
                            onClickCapture={() =>
                              remember(
                                [file.path, ...recent.filter((x) => x !== file.path)].slice(0, 10),
                              )
                            }
                            title={
                              file.taskId
                                ? s.viewWithChanges(file.path, file.taskId)
                                : s.open(file.path)
                            }
                            aria-current={open ? 'true' : undefined}
                            onClick={() =>
                              file.origins.length > 1
                                ? choose(file.path)
                                : onOpenFile({
                                    path: file.path,
                                    taskId: file.taskId,
                                    branch: file.branch,
                                    owner: file.owner,
                                  })
                            }
                          >
                            {file.path}
                            {file.origins.length > 1 && (
                              <small aria-hidden="true"> ×{file.origins.length}</small>
                            )}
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
              {hidden > 0 && (
                <button
                  className={styles.more}
                  onClick={() =>
                    window.dispatchEvent(new CustomEvent('chalk:find', { detail: part }))
                  }
                >
                  {s.more(hidden)} · {t.fullSearch}
                </button>
              )}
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
      {task.status === 'en_marcha' && <p>{checksSummary(task.checks).text}</p>}
      {phase && (
        <p className={styles.phase} data-testid={`fase-${task.id}`}>
          {s.isDoing(doer?.name, PHASE_LABELS[phase])}
          {task.lastActivityAt && (
            <>
              {' '}
              · {t.activityAt} {new Date(task.lastActivityAt).toLocaleTimeString(t.locale)}
            </>
          )}
        </p>
      )}
      {children}
    </article>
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
  repo,
  approval,
  task,
  onClose,
}: {
  repo: string | null;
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
      {repo && task && <Integration task={task} repo={repo} />}
      <button type="button" className={styles.more} onClick={onClose}>
        {s.gotIt}
      </button>
    </div>
  );
}
