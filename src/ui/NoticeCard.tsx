import { GATE_TOOL } from '../core/permissions';
import { Avatar } from './Avatar';
import { InterruptedBox } from './InterruptedBox';
import { permissionSummary } from './PermissionBox';
import { NOTICE_TITLES, isPending, resolvedLabel, type Notice } from '../core/notices';
import type { ClassroomState } from '../core/types';
import styles from './NoticeCard.module.css';
import { t } from '../i18n';
import { taskDoer } from '../core/engine';

const s = t.notices;

/** Lo que se puede hacer desde una tarjeta, sin salir del chat. */
export interface NoticeHandlers {
  state: ClassroomState;
  /** Lleva al permiso entero, en Revisar: el chat solo lo cuenta en una línea. */
  onShowPermission: (taskId: string) => void;
  /** Abre la entrega en Revisar, en el panel de la derecha. */
  onReview: (taskId: string) => void;
  onRetry: (taskId: string) => void;
  onDiscard: (taskId: string) => void;
  /** Reanuda una tarea que se cortó al cerrar la app, o la deja en ideas. */
  onResume: (taskId: string) => void;
  onAbandon: (taskId: string) => void;
  /** Pregunta al profesor por la tarea (con el profesor contratado). */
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
            s.answered(notices.length, summary)
          )}
        </span>
      </p>
    );
  }

  return (
    <section className={styles.card} aria-label={s.label} data-testid="avisos">
      <p className={styles.kicker}>{kicker(state, notices)}</p>
      <ul className={styles.rows}>
        {notices.map((notice) => (
          <NoticeRow key={notice.key} notice={notice} handlers={handlers} />
        ))}
      </ul>
    </section>
  );
}

/** «Aviso de un alumno», «Aviso del profesor» si es una tarea que hizo él, o «Avisos» si hay de los dos. */
function kicker(state: ClassroomState, notices: Notice[]): string {
  const byTeacher = notices.filter((n) => state.tasks.find((t) => t.id === n.taskId)?.teacher);
  if (byTeacher.length === notices.length)
    return notices.length === 1 ? s.teacherOne : s.teacherMany(notices.length);
  if (byTeacher.length === 0) return notices.length === 1 ? s.one : s.many(notices.length);
  return s.mixed(notices.length);
}

function NoticeRow({ notice, handlers }: { notice: Notice; handlers: NoticeHandlers }) {
  const { state } = handlers;
  const task = state.tasks.find((t) => t.id === notice.taskId);
  const doer = taskDoer(state, task);
  const pending = isPending(state, notice);
  const head = (
    <>
      {doer && <Avatar animal={doer.animal} size={18} />}
      <span className={styles.line}>
        <strong>{doer ? doer.name : s.aStudent}</strong> · {notice.taskId}{' '}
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

  if (notice.kind === 'permiso') {
    const gate = task.permission?.tool === GATE_TOOL;
    return (
      <li
        className={`${styles.row} ${styles.brief}`}
        data-testid={`aviso-${notice.taskId}`}
        title={task.title}
      >
        <p className={styles.head}>
          {doer && <Avatar animal={doer.animal} size={18} />}
          <span className={styles.line}>
            <strong>{doer ? doer.name : s.aStudent}</strong> · {task.id}{' '}
            {gate ? '' : `${NOTICE_TITLES.permiso}: `}
            {permissionSummary(task)}
          </span>
        </p>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.primary}
            onClick={() => handlers.onShowPermission(task.id)}
          >
            {t.permission.answer}
          </button>
        </div>
      </li>
    );
  }

  return (
    <li className={styles.row} data-testid={`aviso-${notice.taskId}`}>
      <p className={styles.head}>{head}</p>
      <p className={styles.title}>{task.title}</p>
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
        <p className={styles.detail}>{s.deniedButContinued(task.denied)}</p>
      )}
      {notice.kind !== 'interrumpida' && (
        <div className={styles.actions}>
          {notice.kind === 'revision' && (
            <>
              <button
                type="button"
                className={styles.primary}
                onClick={() => handlers.onReview(task.id)}
              >
                {s.review}
              </button>
            </>
          )}
          {(notice.kind === 'fallo' || notice.kind === 'denegado') && (
            <>
              <button
                type="button"
                className={styles.primary}
                onClick={() => handlers.onRetry(task.id)}
              >
                {s.retry}
              </button>
              <button type="button" onClick={() => handlers.onDiscard(task.id)}>
                {s.discard}
              </button>
            </>
          )}
          {handlers.onAskTeacher && (
            <button type="button" onClick={() => handlers.onAskTeacher?.(task.id)}>
              {s.askTeacher}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

function taskTitle(state: ClassroomState, taskId: string | undefined): string {
  const title = state.tasks.find((t) => t.id === taskId)?.title;
  return title ? s.quoted(title) : '';
}
