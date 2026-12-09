import type { Task } from '../core/types';
import styles from './PermissionBox.module.css';
import own from './InterruptedBox.module.css';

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
  return (
    <div
      className={`${styles.box} ${own.box} ${compact ? styles.compact : ''}`}
      data-testid={`interrumpida-${task.id}`}
      role="alert"
    >
      <p className={`${styles.kicker} ${own.kicker}`}>Se quedó a medias</p>
      <p className={styles.title}>La app se cerró mientras trabajaba</p>
      {!compact && (
        <p className={styles.note}>
          Lo que llevaba sigue en su carpeta y su CLI recuerda la conversación. Si la reanudas,
          sigue donde lo dejó.
        </p>
      )}
      <div className={styles.actions}>
        <button type="button" className={styles.allow} onClick={() => onResume(task.id)}>
          Reanudar
        </button>
        <button type="button" className={styles.deny} onClick={() => onAbandon(task.id)}>
          Dejarla en ideas
        </button>
      </div>
    </div>
  );
}
