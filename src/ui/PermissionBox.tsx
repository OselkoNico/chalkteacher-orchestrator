import type { Task } from '../core/types';
import styles from './PermissionBox.module.css';

/**
 * Lo que pide un alumno real que se ha parado: la orden exacta, por qué, y
 * Aprobar o Denegar. Sale en su sesión, en su ficha y en el panel; nunca en el
 * chat del profesor. Al aprobar sigue su misma sesión donde lo dejó.
 */
export function PermissionBox({
  task,
  onAnswer,
  compact = false,
}: {
  task: Task;
  onAnswer: (taskId: string, allow: boolean) => void;
  compact?: boolean;
}) {
  const permission = task.permission;
  if (!permission) return null;
  const waiting = permission.state === 'pendiente';
  return (
    <div
      className={compact ? `${styles.box} ${styles.compact}` : styles.box}
      data-testid={`permiso-${task.id}`}
      role={waiting ? 'alert' : undefined}
    >
      <p className={styles.title}>
        {waiting ? 'Pide permiso para' : 'Permiso aprobado, sigue con'}{' '}
        <code className={styles.command}>{permission.command}</code>
      </p>
      {permission.reason && !compact && <p className={styles.reason}>{permission.reason}</p>}
      {waiting && task.providerId === 'codex' && !compact && (
        <p className={styles.note}>
          Con Codex, aprobar le deja usar la red en el siguiente turno, sin salir de su carpeta.
        </p>
      )}
      {waiting && (
        <div className={styles.actions}>
          <button type="button" className={styles.allow} onClick={() => onAnswer(task.id, true)}>
            Aprobar
          </button>
          <button type="button" className={styles.deny} onClick={() => onAnswer(task.id, false)}>
            Denegar
          </button>
        </div>
      )}
    </div>
  );
}
