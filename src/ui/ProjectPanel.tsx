import { useState, type ReactNode } from 'react';
import { touchedFiles } from '../core/engine';
import type { Agent, ClassroomState, Task } from '../core/types';
import { ActionLog } from './ActionLog';
import styles from './ProjectPanel.module.css';

interface Props {
  state: ClassroomState;
  selectedAgentId: string | null;
  onApprove: (taskId: string) => void;
}

interface FileRow {
  path: string;
  /** Alumno que lo está tocando ahora, si hay alguno. */
  touchingAgent: Agent | undefined;
  /** Ya cambiado en una tarea entregada o terminada. */
  changed: boolean;
}

/**
 * Columna derecha: el proyecto y lo que va tocando cada alumno. Si hay un
 * alumno elegido a la izquierda, se ve solo su trabajo; el historial es
 * siempre el de toda la clase.
 */
/** Entradas del historial que se ven sin desplegar. */
const RECENT_LOG = 8;

export function ProjectPanel({ state, selectedAgentId, onApprove }: Props) {
  const [showAllLog, setShowAllLog] = useState(false);
  const selected = state.agents.find((a) => a.id === selectedAgentId);
  const mine = (task: Task) => selected === undefined || task.agentId === selected.id;

  const running = state.tasks.filter((t) => t.status === 'en_marcha' && mine(t));
  const review = state.tasks.filter((t) => t.status === 'en_revision' && mine(t));
  const files = projectFiles(state, state.tasks.filter(mine));

  return (
    <aside className={styles.panel} aria-label="Proyecto">
      <h2 className={styles.title}>
        {selected ? `${selected.animal} Trabajo de ${selected.name}` : 'Proyecto'}
      </h2>

      <section aria-label="Archivos del proyecto">
        <h3 className={styles.heading}>Archivos</h3>
        {files.length === 0 ? (
          <p className={styles.empty}>Ningún archivo en uso.</p>
        ) : (
          <ul className={styles.files} data-testid="archivos-proyecto">
            {files.map((file) => (
              <li key={file.path} className={styles.file}>
                <span className={styles.path}>{file.path}</span>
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
      </section>

      <section aria-label="En marcha">
        <h3 className={styles.heading}>En marcha</h3>
        {running.length === 0 && <p className={styles.empty}>Nadie trabajando.</p>}
        {running.map((task) => (
          <TaskBlock key={task.id} task={task} state={state} />
        ))}
      </section>

      <section aria-label="Para revisar" data-testid="panel-revision">
        <h3 className={styles.heading}>Para revisar</h3>
        {review.length === 0 && <p className={styles.empty}>Nada pendiente.</p>}
        {review.map((task) => (
          <ReviewItem key={task.id} task={task} state={state} onApprove={onApprove} />
        ))}
      </section>

      <section aria-label="Historial" className={styles.activity}>
        <h3 className={styles.heading}>Historial de toda la clase</h3>
        <ActionLog log={showAllLog ? state.log : state.log.slice(-RECENT_LOG)} />
        {state.log.length > RECENT_LOG && (
          <button type="button" className={styles.more} onClick={() => setShowAllLog((v) => !v)}>
            {showAllLog ? 'Ver solo lo último' : `Ver todo (${state.log.length})`}
          </button>
        )}
      </section>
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
  const agent = state.agents.find((a) => a.id === task.agentId);
  const touched = touchedFiles(task);
  return (
    <article className={styles.task} data-testid={`panel-${task.id}`}>
      <header className={styles.taskHead}>
        <span aria-hidden="true">{agent?.animal}</span>
        <strong>{task.id}</strong> {task.title}
      </header>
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

/** Una entrega para revisar: plegada, con el botón de aprobar siempre a mano. */
function ReviewItem({
  task,
  state,
  onApprove,
}: {
  task: Task;
  state: ClassroomState;
  onApprove: (taskId: string) => void;
}) {
  const agent = state.agents.find((a) => a.id === task.agentId);
  return (
    <div className={styles.review} data-testid={`revision-${task.id}`}>
      <details>
        <summary className={styles.reviewHead}>
          <span aria-hidden="true">{agent?.animal}</span> <strong>{task.id}</strong> {task.title}
        </summary>
        <TaskBlock task={task} state={state} />
      </details>
      <button type="button" onClick={() => onApprove(task.id)}>
        Aprobar
      </button>
    </div>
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
