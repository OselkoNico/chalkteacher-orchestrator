import type { Task } from '../core/types';
import styles from './PermissionBox.module.css';
import own from './InterruptedBox.module.css';
import { t } from '../i18n';

/**
 * Una tarea real que se cortó al cerrar la app. Su carpeta y la sesión de su
 * CLI siguen ahí: «Reanudar» la retoma donde la dejó; «Dejarla en ideas» la
 * aparca con su carpeta, para reintentarla o descartarla después.
 */
export function InterruptedBox({
  task,
  onResume,
  onAbandon,
  compact = false,
}: {
  task: Task;
  onResume: (taskId: string) => void;
  onAbandon: (taskId: string) => void;
  compact?: boolean;
}) {
  if (task.interruption !== 'esperando') return null;
  const s = t.interrupted;
  return (
    <div
      className={`${styles.box} ${own.box} ${compact ? styles.compact : ''}`}
      data-testid={`interrumpida-${task.id}`}
      role="alert"
    >
      <p className={`${styles.kicker} ${own.kicker}`}>{s.kicker}</p>
      <p className={styles.title}>{s.title}</p>
      {!compact && <p className={styles.note}>{s.note}</p>}
      <div className={styles.actions}>
        <button type="button" className={styles.allow} onClick={() => onResume(task.id)}>
          {s.resume}
        </button>
        <button type="button" className={styles.deny} onClick={() => onAbandon(task.id)}>
          {s.abandon}
        </button>
      </div>
    </div>
  );
}
