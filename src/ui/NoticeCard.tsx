import { Avatar } from './Avatar';
import { InterruptedBox } from './InterruptedBox';
import { PermissionBox } from './PermissionBox';
import { NOTICE_TITLES, isPending, resolvedLabel, type Notice } from '../core/notices';
import type { ClassroomState } from '../core/types';
import styles from './NoticeCard.module.css';

/** Lo que se puede hacer desde una tarjeta, sin salir del chat. */
export interface NoticeHandlers {
  state: ClassroomState;
  onAnswerPermission: (taskId: string, allow: boolean, instruction?: string) => void;
  /** Abre la entrega en Revisar, en el panel de la derecha. */
  onReview: (taskId: string) => void;
  onApprove: (taskId: string) => void;
  onRetry: (taskId: string) => void;
  onDiscard: (taskId: string) => void;
  /** Reanuda una tarea que se cortó al cerrar la app, o la deja en ideas. */
  onResume: (taskId: string) => void;
  onAbandon: (taskId: string) => void;
  /** Pregunta al profesor por la tarea (solo con el profesor real). */
  onAskTeacher?: ((taskId: string) => void) | undefined;
}

/**
 * Una tarjeta de avisos en el chat del profesor. La pinta la app con el estado
 * del aula: el modelo ni la ve ni gasta tokens en ella. Cada aviso respondido
 * se pliega en una línea, y cuando ya no queda nada pendiente la tarjeta
 * entera ocupa una sola línea.
 */
export function NoticeCard({ notices, handlers }: { notices: Notice[]; handlers: NoticeHandlers }) {
  const { state } = handlers;
  const pending = notices.filter((n) => isPending(state, n));

  if (pending.length === 0) {
    const summary = notices.map((n) => `${n.taskId} ${resolvedLabel(state, n)}`).join(' · ');
    return (
      <p className={styles.folded} data-testid="avisos-plegados" title={summary}>
        <span className={styles.check}>✓</span>
        <span className={styles.line}>
          {notices.length === 1 ? (
            <>
              <strong>{notices[0]?.taskId}</strong> {taskTitle(state, notices[0]?.taskId)} ·{' '}
              {notices[0] && resolvedLabel(state, notices[0])}
            </>
          ) : (
            <>
              {notices.length} avisos respondidos: {summary}
            </>
          )}
        </span>
      </p>
    );
  }

  return (
    <section className={styles.card} aria-label="Avisos de los alumnos" data-testid="avisos">
      <p className={styles.kicker}>
        {notices.length === 1 ? 'Aviso de un alumno' : `Avisos de los alumnos · ${notices.length}`}
      </p>
      <ul className={styles.rows}>
        {notices.map((notice) => (
          <NoticeRow key={notice.key} notice={notice} handlers={handlers} />
        ))}
      </ul>
    </section>
  );
}

function NoticeRow({ notice, handlers }: { notice: Notice; handlers: NoticeHandlers }) {
  const { state } = handlers;
  const task = state.tasks.find((t) => t.id === notice.taskId);
  const agent = state.agents.find((a) => a.id === task?.agentId);
  const pending = isPending(state, notice);
  const head = (
    <>
      {agent && <Avatar animal={agent.animal} size={18} />}
      <span className={styles.line}>
        <strong>{agent?.name ?? 'Un alumno'}</strong> · {notice.taskId}{' '}
        {pending ? NOTICE_TITLES[notice.kind] : `· ${resolvedLabel(state, notice)}`}
      </span>
    </>
  );

  if (!task || !pending) {
    return (
      <li className={styles.rowFolded} data-testid={`aviso-${notice.taskId}`} data-plegado="si">
        <span className={styles.check}>✓</span>
        {head}
      </li>
    );
  }

  return (
    <li className={styles.row} data-testid={`aviso-${notice.taskId}`}>
      <p className={styles.head}>{head}</p>
      <p className={styles.title}>{task.title}</p>
      {notice.kind === 'permiso' && (
        <PermissionBox task={task} onAnswer={handlers.onAnswerPermission} compact />
      )}
      {notice.kind === 'interrumpida' && (
        <InterruptedBox
          task={task}
          onResume={handlers.onResume}
          onAbandon={handlers.onAbandon}
          compact
        />
      )}
      {(notice.kind === 'fallo' || notice.kind === 'denegado') && task.failure && (
        <p className={styles.detail}>{task.failure}</p>
      )}
      {notice.kind === 'revision' && task.denied && (
        <p className={styles.detail}>Se le denegó: {task.denied}. Siguió sin ello.</p>
      )}
      {notice.kind !== 'permiso' && notice.kind !== 'interrumpida' && (
        <div className={styles.actions}>
          {notice.kind === 'revision' && (
            <>
              <button
                type="button"
                className={styles.primary}
                onClick={() => handlers.onReview(task.id)}
              >
                Revisar →
              </button>
              {!task.real && (
                <button type="button" onClick={() => handlers.onApprove(task.id)}>
                  Aprobar
                </button>
              )}
            </>
          )}
          {(notice.kind === 'fallo' || notice.kind === 'denegado') && (
            <>
              <button
                type="button"
                className={styles.primary}
                onClick={() => handlers.onRetry(task.id)}
              >
                Reintentar
              </button>
              {task.real && (
                <button type="button" onClick={() => handlers.onDiscard(task.id)}>
                  Descartar
                </button>
              )}
            </>
          )}
          {handlers.onAskTeacher && (
            <button type="button" onClick={() => handlers.onAskTeacher?.(task.id)}>
              ¿Qué opinas, profe?
            </button>
          )}
        </div>
      )}
    </li>
  );
}

function taskTitle(state: ClassroomState, taskId: string | undefined): string {
  const title = state.tasks.find((t) => t.id === taskId)?.title;
  return title ? `«${title}»` : '';
}
