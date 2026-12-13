import { useState } from 'react';
import type { Task } from '../core/types';
import styles from './PermissionBox.module.css';
import { t } from '../i18n';

/**
 * Lo que pide un alumno real que se ha parado: la orden exacta, por qué, y
 * Aprobar o Denegar. Sale en su sesión, en su ficha, en el panel y, en
 * pequeño, como tarjeta en el chat del profesor (sin pasar por el modelo). En vivo (Claude Code) el alumno espera la respuesta sin
 * parar; si se paró al final de su turno, al aprobar la app ejecuta la orden
 * y el alumno sigue su misma sesión donde lo dejó. Lo de la lista negra ni se
 * pregunta.
 */
export function PermissionBox({
  task,
  onAnswer,
  compact = false,
}: {
  task: Task;
  onAnswer: (taskId: string, allow: boolean, instruction?: string) => void;
  compact?: boolean;
}) {
  const s = t.permission;
  const [writing, setWriting] = useState(false);
  const [instruction, setInstruction] = useState('');
  const permission = task.permission;
  if (!permission) return null;
  const waiting = permission.state === 'pendiente';
  return (
    <div
      className={compact ? `${styles.box} ${styles.compact}` : styles.box}
      data-testid={`permiso-${task.id}`}
      role={waiting ? 'alert' : undefined}
    >
      <p className={styles.kicker}>{waiting ? s.asking : s.approved}</p>
      {/* Lo que quiere hacer, en claro; la orden exacta va debajo, como detalle. */}
      <p className={styles.title}>{permission.what || s.use(permission.tool)}</p>
      {!compact && (
        <p className={styles.reason}>
          {permission.reason ? (
            <>
              <strong>{s.what}</strong> {permission.reason}
            </>
          ) : (
            s.noReason
          )}
        </p>
      )}
      <code className={styles.command} title={s.exactCommand}>
        {permission.command}
      </code>
      {waiting && !compact && (
        <p className={styles.note}>
          {permission.live ? s.liveNote : permission.tool === 'Bash' ? s.bashNote : s.resumeNote}
        </p>
      )}
      {waiting && (
        <div className={styles.actions}>
          <button type="button" className={styles.allow} onClick={() => onAnswer(task.id, true)}>
            {s.approve}
          </button>
          <button type="button" className={styles.deny} onClick={() => onAnswer(task.id, false)}>
            {s.deny}
          </button>
          <button
            type="button"
            className={styles.deny}
            aria-expanded={writing}
            onClick={() => setWriting((w) => !w)}
          >
            {s.other}
          </button>
        </div>
      )}
      {/* Ni sí ni no: le dices qué hacer en su lugar y sigue con ello. */}
      {waiting && writing && (
        <form
          className={styles.instead}
          onSubmit={(event) => {
            event.preventDefault();
            if (!instruction.trim()) return;
            onAnswer(task.id, false, instruction.trim());
            setInstruction('');
            setWriting(false);
          }}
        >
          <textarea
            value={instruction}
            maxLength={500}
            rows={2}
            placeholder={s.otherPlaceholder}
            aria-label={s.otherLabel}
            onChange={(event) => setInstruction(event.target.value)}
          />
          <button type="submit" className={styles.allow} disabled={!instruction.trim()}>
            {s.send}
          </button>
        </form>
      )}
    </div>
  );
}
