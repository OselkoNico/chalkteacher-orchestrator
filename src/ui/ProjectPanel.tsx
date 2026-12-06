import { useEffect, useState, type ReactNode } from 'react';
import { touchedFiles } from '../core/engine';
import { agentLabel, formatTokens, taskEffort } from '../core/live';
import { Markdown } from './Markdown';
import { PermissionBox } from './PermissionBox';
import type { Approval, RealAgents } from '../useRealAgents';
import type { Agent, ClassroomState, Task } from '../core/types';
import { ActionLog } from './ActionLog';
import styles from './ProjectPanel.module.css';

interface Props {
  state: ClassroomState;
  selectedAgentId: string | null;
  onApprove: (taskId: string) => void;
  onAnswerPermission: (taskId: string, allow: boolean) => void;
  real: RealAgents;
  /** Una revisión que enseñar: abre la pestaña Revisar y la lleva a la vista. */
  focus?: { taskId: string; at: number } | null;
}

interface FileRow {
  path: string;
  /** Alumno que lo está tocando ahora, si hay alguno. */
  touchingAgent: Agent | undefined;
  /** Ya cambiado en una tarea entregada o terminada. */
  changed: boolean;
}

type Tab = 'revisar' | 'proyecto' | 'historial';

/** Entradas del historial que se ven sin desplegar. */
const RECENT_LOG = 12;

/**
 * Columna derecha, en tres pestañas: lo que hay que revisar (con lo que está
 * en marcha), los archivos del proyecto y el historial. Si hay un alumno
 * elegido a la izquierda, se ve solo su trabajo; el historial es siempre el de
 * toda la clase. Todo lo que pide tu visto bueno vive aquí, nunca en el chat.
 */
export function ProjectPanel({
  state,
  selectedAgentId,
  onApprove,
  onAnswerPermission,
  real,
  focus = null,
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
  const taskFiles = projectFiles(state, state.tasks.filter(mine));
  // Con un repositorio real, sus archivos de verdad, marcados si una tarea los toca.
  const files = real.repoFiles
    ? mergeRepoFiles(real.repoFiles.files, taskFiles, selected !== undefined)
    : taskFiles;
  const hidden = real.repoFiles ? real.repoFiles.total - real.repoFiles.files.length : 0;

  const tabs: { id: Tab; label: string; badge?: number }[] = [
    { id: 'revisar', label: 'Revisar', badge: review.length + asking.length },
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
            <span aria-hidden="true">{selected.animal}</span> Solo el trabajo de {selected.name}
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
            {asking.length > 0 && (
              <section aria-label="Permisos" data-testid="panel-permisos">
                <h3 className={styles.heading}>Piden permiso</h3>
                {asking.map((task) => (
                  <div key={task.id} className={styles.asking}>
                    <p className={styles.askingHead}>
                      <span aria-hidden="true">
                        {state.agents.find((a) => a.id === task.agentId)?.animal}
                      </span>{' '}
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
                {files.map((file) => (
                  <li key={file.path} className={styles.file}>
                    {real.repoFiles ? (
                      <button
                        type="button"
                        className={styles.pathButton}
                        title={`Abrir ${file.path}`}
                        onClick={() => real.openFile(file.path)}
                      >
                        {file.path}
                      </button>
                    ) : (
                      <span className={styles.path}>{file.path}</span>
                    )}
                    {file.touchingAgent ? (
                      <span title={`Lo está tocando ${file.touchingAgent.name}`}>
                        ✎ {file.touchingAgent.animal}
                      </span>
                    ) : (
                      file.changed && (
                        <span className={styles.changed} title="Cambiado">
                          ✓
                        </span>
                      )
                    )}
                  </li>
                ))}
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
  return (
    <article className={styles.task} data-testid={`panel-${task.id}`}>
      {!bare && (
        <header className={styles.taskHead}>
          <span aria-hidden="true">{agent?.animal}</span> <strong>{task.id}</strong> {task.title}
        </header>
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
  real,
}: {
  task: Task;
  state: ClassroomState;
  onApprove: (taskId: string) => void;
  real: RealAgents;
}) {
  const agent = state.agents.find((a) => a.id === task.agentId);
  const provider = state.providers.find((p) => p.id === task.providerId);
  const onlyReport = task.real && task.changes.length === 0;
  const [patch, setPatch] = useState<string | null>(null);
  const error = real.taskErrors[task.id];

  return (
    <div className={styles.review} data-testid={`revision-${task.id}`}>
      <details open>
        <summary className={styles.reviewHead}>
          <span aria-hidden="true">{agent?.animal}</span> <strong>{task.id}</strong> {task.title}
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
            {task.summary && <Markdown text={task.summary} onOpenFile={real.openFile} />}
            {!onlyReport && task.branch && <p className={styles.branch}>{task.branch}</p>}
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
      </div>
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
 * Los archivos reales del repositorio con las marcas de las tareas. Con un
 * alumno elegido, solo los que ha tocado él.
 */
function mergeRepoFiles(repoFiles: string[], taskFiles: FileRow[], onlyTasks: boolean): FileRow[] {
  const marks = new Map(taskFiles.map((row) => [row.path, row]));
  if (onlyTasks) return taskFiles.filter((row) => repoFiles.includes(row.path) || row.changed);
  return repoFiles.map(
    (path) => marks.get(path) ?? { path, touchingAgent: undefined, changed: false },
  );
}

/** Los archivos que aparecen en estas tareas, sin repetir y ordenados. */
function projectFiles(state: ClassroomState, tasks: Task[]): FileRow[] {
  const rows = new Map<string, FileRow>();
  for (const task of tasks) {
    const touched = touchedFiles(task);
    for (const path of task.files) {
      const row = rows.get(path) ?? { path, touchingAgent: undefined, changed: false };
      if (task.status === 'en_marcha' && touched.includes(path)) {
        row.touchingAgent = state.agents.find((a) => a.id === task.agentId);
      }
      if (task.status === 'en_revision' || task.status === 'terminada') row.changed = true;
      rows.set(path, row);
    }
  }
  return [...rows.values()].sort((a, b) => a.path.localeCompare(b.path));
}
