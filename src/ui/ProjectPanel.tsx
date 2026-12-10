import { useEffect, useState, type ReactNode } from 'react';
import { Avatar } from './Avatar';
import { touchedFiles } from '../core/engine';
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
import styles from './ProjectPanel.module.css';

interface Props {
  state: ClassroomState;
  selectedAgentId: string | null;
  onApprove: (taskId: string) => void;
  onAnswerPermission: (taskId: string, allow: boolean, instruction?: string) => void;
  /** «Pedir cambios»: vuelve al mismo alumno, en su carpeta y su sesión. */
  onRequestChanges?: (taskId: string, feedback: string) => void;
  /** «Descartar»: si es real, se borran su carpeta (worktree) y su rama. */
  onDiscard?: (taskId: string) => void;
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
  /** El archivo abierto ahora en el centro, para marcarlo en la lista. */
  openPath?: { path: string; taskId: string | null } | null;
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

type Tab = 'revisar' | 'proyecto' | 'historial';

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
  real,
  policy,
  focus = null,
  onOpenFile,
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
  // Con un repositorio real, los archivos inventados de las tareas simuladas no existen:
  // solo cuentan los de los alumnos reales.
  const taskFiles = projectFiles(
    state,
    state.tasks.filter((t) => mine(t) && (!real.repoFiles || t.real)),
  );
  // Con un repositorio real, sus archivos de verdad, marcados si una tarea los toca.
  const files = real.repoFiles
    ? mergeRepoFiles(real.repoFiles, taskFiles, selected !== undefined)
    : taskFiles;
  const hidden = real.repoFiles ? real.repoFiles.total - real.repoFiles.files.length : 0;

  const tabs: { id: Tab; label: string; badge?: number }[] = [
    {
      id: 'revisar',
      label: 'Revisar',
      badge: review.length + asking.length + state.permissions.proposals.length,
    },
    { id: 'proyecto', label: 'Proyecto' },
    { id: 'historial', label: 'Historial' },
  ];

  return (
    <aside className={styles.panel} aria-label="Proyecto">
      <div className={styles.tabs} role="tablist" aria-label="Panel del proyecto">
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
              <section aria-label="Permisos" data-testid="panel-permisos">
                <h3 className={styles.heading}>Piden permiso</h3>
                {asking.map((task) => (
                  <div key={task.id} className={styles.asking}>
                    <p className={styles.askingHead}>
                      <Avatar
                        animal={state.agents.find((a) => a.id === task.agentId)?.animal ?? ''}
                        size={20}
                      />{' '}
                      <strong>{task.id}</strong> {task.title}
                    </p>
                    <PermissionBox task={task} onAnswer={onAnswerPermission} />
                  </div>
                ))}
              </section>
            )}
            <section aria-label="Para revisar" data-testid="panel-revision">
              {review.length === 0 && <p className={styles.empty}>Nada pendiente de revisar.</p>}
              {review.map((task) => (
                <ReviewItem
                  key={task.id}
                  task={task}
                  state={state}
                  onApprove={onApprove}
                  onRequestChanges={onRequestChanges}
                  onDiscard={onDiscard}
                  real={real}
                />
              ))}
            </section>
            <section aria-label="En marcha">
              <h3 className={styles.heading}>En marcha</h3>
              {running.length === 0 && <p className={styles.empty}>Nadie trabajando.</p>}
              {running.map((task) => (
                <TaskBlock key={task.id} task={task} state={state} />
              ))}
            </section>
          </>
        )}

        {tab === 'proyecto' && policy && (
          <PermissionSettings policy={state.permissions} handlers={policy} />
        )}
        {tab === 'proyecto' && (
          <section aria-label="Archivos del proyecto">
            <h3 className={styles.heading}>
              Archivos
              {real.repoFiles && ` · ${real.repoFiles.total}`}
            </h3>
            {real.available && !real.repo && (
              <p className={styles.empty}>
                Elige el proyecto junto al profesor para ver sus archivos.
              </p>
            )}
            {files.length === 0 ? (
              <p className={styles.empty}>
                {selected && real.repoFiles
                  ? 'No ha tocado ningún archivo.'
                  : 'Ningún archivo en uso.'}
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
                              ? `Ver ${file.path} con los cambios de ${file.taskId}`
                              : `Abrir ${file.path}`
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
                          className={file.touchingTask?.delivered ? styles.pendingMark : undefined}
                          data-testid={`marca-${file.path}`}
                          title={
                            file.touchingTask?.delivered
                              ? `${file.touchingAgent.name} lo cambió en ${file.touchingTask.id}: sin aprobar todavía. Otro alumno que lo toque te avisará.`
                              : `Lo está tocando ${file.touchingAgent.name}${file.touchingTask ? ` en ${file.touchingTask.id}` : ''}`
                          }
                        >
                          ✎ <Avatar animal={file.touchingAgent.animal} size={16} />
                          {file.touchingTask?.delivered && ` ${file.touchingTask.id}`}
                        </span>
                      ) : file.taskId ? (
                        <span
                          className={styles.changed}
                          title={`Cambiado en ${file.owner ?? file.taskId}`}
                        >
                          ± {file.taskId}
                        </span>
                      ) : file.modified ? (
                        <span
                          className={styles.modified}
                          title="Con cambios sin confirmar en tu copia"
                        >
                          M
                        </span>
                      ) : (
                        file.changed && (
                          <span className={styles.changed} title="Cambiado">
                            ✓
                          </span>
                        )
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {hidden > 0 && <p className={styles.empty}>Y {hidden} más que no caben en la lista.</p>}
            {real.available && real.repo && (
              <p className={styles.empty}>
                Cada tarea real trabaja en su propia rama y carpeta; tu copia de trabajo no se toca.
                Al aprobar, se confirma en esa rama y la fusionas tú.
              </p>
            )}
          </section>
        )}

        {tab === 'historial' && (
          <section aria-label="Historial">
            <h3 className={styles.heading}>Toda la clase</h3>
            <ActionLog log={showAllLog ? state.log : state.log.slice(-RECENT_LOG)} />
            {state.log.length > RECENT_LOG && (
              <button
                type="button"
                className={styles.more}
                onClick={() => setShowAllLog((v) => !v)}
              >
                {showAllLog ? 'Ver solo lo último' : `Ver todo (${state.log.length})`}
              </button>
            )}
          </section>
        )}
      </div>
    </aside>
  );
}

function TaskBlock({
  task,
  state,
  children,
  bare = false,
}: {
  task: Task;
  state: ClassroomState;
  children?: ReactNode;
  /** Sin cabecera, cuando ya la pone quien lo envuelve. */
  bare?: boolean;
}) {
  const agent = state.agents.find((a) => a.id === task.agentId);
  const touched = touchedFiles(task);
  const phase = taskPhase(task);
  return (
    <article className={styles.task} data-testid={`panel-${task.id}`}>
      {!bare && (
        <header className={styles.taskHead}>
          {agent && <Avatar animal={agent.animal} size={20} />} <strong>{task.id}</strong>{' '}
          {task.title}
        </header>
      )}
      {task.request && (
        <blockquote className={styles.request} title="Tus palabras, tal cual le llegan al alumno">
          {task.request}
        </blockquote>
      )}
      {task.description && <p className={styles.description}>{task.description}</p>}
      {task.doneWhen && <p className={styles.description}>Terminada cuando: {task.doneWhen}</p>}
      {task.limits && <p className={styles.description}>Límites: {task.limits}</p>}
      {task.branch && <p className={styles.branch}>{task.branch}</p>}
      <ul className={styles.diff}>
        {task.files.map((path) => (
          <li key={path} className={touched.includes(path) ? styles.touched : styles.pending}>
            {touched.includes(path) ? '± ' : '· '}
            {path}
          </li>
        ))}
      </ul>
      {task.status === 'en_marcha' && (
        <progress className={styles.progress} max={100} value={task.progress} />
      )}
      {phase && (
        <p className={styles.phase} data-testid={`fase-${task.id}`}>
          {agent?.name ?? 'El alumno'} está {PHASE_LABELS[phase]}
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
  real,
}: {
  task: Task;
  state: ClassroomState;
  onApprove: (taskId: string) => void;
  onRequestChanges?: ((taskId: string, feedback: string) => void) | undefined;
  onDiscard?: ((taskId: string) => void) | undefined;
  real: RealAgents;
}) {
  const [asking, setAsking] = useState(false);
  const [feedback, setFeedback] = useState('');
  const agent = state.agents.find((a) => a.id === task.agentId);
  const provider = state.providers.find((p) => p.id === task.providerId);
  const onlyReport = task.real && task.changes.length === 0;
  const guardFiles = touchesGuard(task.changes.map((c) => c.path));
  const [patch, setPatch] = useState<string | null>(null);
  const error = real.taskErrors[task.id];
  // Con cambios en archivos, si probó o no es lo primero que conviene saber.
  const checks = !onlyReport || task.checks.length > 0 ? checksSummary(task.checks) : null;

  return (
    <div className={styles.review} data-testid={`revision-${task.id}`}>
      <details open>
        <summary className={styles.reviewHead}>
          {agent && <Avatar animal={agent.animal} size={20} />} <strong>{task.id}</strong>{' '}
          {task.title}
          <span className={styles.tag}>en revisión</span>
        </summary>
        {task.real ? (
          <div className={styles.task}>
            {agent && (
              <p className={styles.usage}>
                {agentLabel(agent, provider?.name, real.clis, task.model, null, taskEffort(task))}
              </p>
            )}
            {onlyReport && (
              <p className={styles.description}>
                Informe sin cambios en archivos: no hay nada que confirmar.
              </p>
            )}
            {checks && (
              <p
                className={styles.checks}
                data-tone={checks.tone}
                data-testid={`pruebas-${task.id}`}
                title="Lo que ejecutó de verdad en su terminal, no lo que dice en su resumen"
              >
                {checks.text}
              </p>
            )}
            {task.summary && <Markdown text={task.summary} onOpenFile={real.openFile} />}
            {!onlyReport && task.branch && <p className={styles.branch}>{task.branch}</p>}
            {task.denied && (
              <p className={styles.description}>
                Se le denegó: {task.denied}. Siguió sin ello; mira si le ha faltado algo.
              </p>
            )}
            {guardFiles.length > 0 && (
              <p className={styles.guard} role="alert" data-testid={`toca-lista-negra-${task.id}`}>
                Ojo: toca la lista negra o los permisos ({guardFiles.join(', ')}). Revísalo con lupa
                antes de fusionar: es lo que frena a los alumnos.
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
                {formatTokens(task.usage.inputTokens + task.usage.cachedTokens)} tokens de entrada (
                {formatTokens(task.usage.cachedTokens)} en caché) ·{' '}
                {formatTokens(task.usage.outputTokens)} de salida
                {task.usage.costUsd !== null && ` · ~${task.usage.costUsd.toFixed(2)} $ estimado`}
              </p>
            )}
            {patch !== null && <pre className={styles.patch}>{patch || 'Sin cambios.'}</pre>}
          </div>
        ) : (
          <TaskBlock task={task} state={state} bare />
        )}
      </details>
      {error && <p className={styles.error}>{error}</p>}
      <div className={styles.actions}>
        <button type="button" className={styles.approve} onClick={() => onApprove(task.id)}>
          {task.real && !onlyReport ? 'Aprobar y confirmar' : 'Aprobar'}
        </button>
        {task.real && !onlyReport && (
          <button
            type="button"
            className={styles.more}
            onClick={() => {
              if (patch !== null) setPatch(null);
              else void real.patch(task.id).then(setPatch);
            }}
          >
            {patch === null ? 'Ver cambios' : 'Ocultar cambios'}
          </button>
        )}
        {onRequestChanges && agent && (
          <button
            type="button"
            className={styles.more}
            aria-expanded={asking}
            onClick={() => setAsking((a) => !a)}
          >
            Pedir cambios
          </button>
        )}
        {onDiscard && (
          <button
            type="button"
            className={styles.more}
            title={
              task.real
                ? 'Se borran su carpeta y su rama: lo que hizo se pierde'
                : 'Deja de salir en la pizarra'
            }
            onClick={() => onDiscard(task.id)}
          >
            Descartar
          </button>
        )}
      </div>
      {/* Vuelve al mismo alumno, que sigue en su carpeta y su sesión con lo que le pidas. */}
      {asking && onRequestChanges && agent && (
        <form
          className={styles.changes}
          onSubmit={(event) => {
            event.preventDefault();
            if (!feedback.trim()) return;
            onRequestChanges(task.id, feedback.trim());
            setFeedback('');
            setAsking(false);
          }}
        >
          <textarea
            value={feedback}
            maxLength={2000}
            rows={3}
            placeholder={`Qué tiene que cambiar ${agent.name}, p. ej. «el botón va a la derecha y faltan pruebas»`}
            aria-label={`Cambios para ${agent.name}`}
            onChange={(event) => setFeedback(event.target.value)}
          />
          <button type="submit" className={styles.approve} disabled={!feedback.trim()}>
            Devolver a {agent.name}
          </button>
        </form>
      )}
    </div>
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
        ✓ <strong>{approval.taskId}</strong> {task?.title ?? ''} aprobada
      </p>
      {approval.commit ? (
        <>
          <p className={styles.description}>
            Confirmada en la rama <code>{approval.branch}</code> (commit{' '}
            <code>{approval.commit}</code>). Tu copia de trabajo no ha cambiado: falta fusionarla
            {approval.base ? (
              <>
                {' '}
                con <code>{approval.base}</code>
              </>
            ) : null}
            .
          </p>
          <pre className={styles.command}>git merge {approval.branch}</pre>
          <p className={styles.description}>
            O súbela y abre una PR: <code>git push -u origin {approval.branch}</code>
          </p>
        </>
      ) : (
        <p className={styles.description}>
          Era un informe sin cambios en archivos: no había nada que confirmar ni fusionar.
        </p>
      )}
      <button type="button" className={styles.more} onClick={onClose}>
        Entendido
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
    const touched = touchedFiles(task);
    const agent = state.agents.find((a) => a.id === task.agentId);
    // Una tarea real sin aprobar tiene su carpeta: ahí están sus cambios de verdad.
    const ownFolder = task.real && (task.status === 'en_marcha' || task.status === 'en_revision');
    // Aprobada: la carpeta ya no está, pero sus cambios siguen en su rama hasta que la fusiones.
    const ownBranch = task.real && task.status === 'terminada' && task.branch !== null;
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
        row.owner = agent ? `${agent.name} · ${task.id}` : task.id;
      }
      rows.set(path, row);
    }
  }
  return [...rows.values()].sort((a, b) => a.path.localeCompare(b.path));
}
