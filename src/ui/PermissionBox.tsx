import { useState } from 'react';
import type { Task } from '../core/types';
import { GATE_TOOL } from '../core/permissions';
import { Markdown } from './Markdown';
import styles from './PermissionBox.module.css';
import { t } from '../i18n';

/**
 * Lo que pide un alumno real que se ha parado: la orden exacta, por qué, y
 * Aprobar o Denegar. Sale en su sesión, en el panel y en «Pendientes»; en la
 * pizarra y en el chat del profesor basta una línea (PermissionLine). En vivo
 * (Claude Code) el alumno espera la respuesta sin parar; si se paró al final de su turno, al aprobar la app ejecuta la orden
 * y el alumno sigue su misma sesión donde lo dejó. Lo de la lista negra ni se
 * pregunta.
 */
export function PermissionBox({
  task,
  onAnswer,
}: {
  task: Task;
  onAnswer: (taskId: string, allow: boolean, instruction?: string) => void;
}) {
  const s = t.permission;
  const [writing, setWriting] = useState(false);
  const [instruction, setInstruction] = useState('');
  const permission = task.permission;
  if (!permission) return null;
  const waiting = permission.state === 'pendiente';
  // Puerta de decisión: no pide una orden, enseña su plan y espera a que decidas.
  const gate = permission.tool === GATE_TOOL;
  if (gate) {
    const g = t.gate;
    return (
      <div
        className={styles.box}
        data-testid={`puerta-${task.id}`}
        role={waiting ? 'alert' : undefined}
      >
        <p className={styles.kicker}>{waiting ? g.kicker : g.approved}</p>
        <p className={styles.title}>{g.title}</p>
        {task.summary && (
          <div className={styles.reason}>
            <Markdown text={task.summary} />
          </div>
        )}
        {waiting && (
          <div className={styles.actions}>
            <button type="button" className={styles.allow} onClick={() => onAnswer(task.id, true)}>
              {g.go}
            </button>
            <button
              type="button"
              className={styles.deny}
              aria-expanded={writing}
              onClick={() => setWriting((w) => !w)}
            >
              {g.change}
            </button>
            <button type="button" className={styles.deny} onClick={() => onAnswer(task.id, false)}>
              {g.stop}
            </button>
          </div>
        )}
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
              placeholder={g.changePlaceholder}
              aria-label={g.changeLabel}
              onChange={(event) => setInstruction(event.target.value)}
            />
            <button type="submit" className={styles.allow} disabled={!instruction.trim()}>
              {g.send}
            </button>
          </form>
        )}
      </div>
    );
  }
  return (
    <div
      className={styles.box}
      data-testid={`permiso-${task.id}`}
      role={waiting ? 'alert' : undefined}
    >
      <p className={styles.kicker}>{waiting ? s.asking : s.approved}</p>
      {/* Lo que quiere hacer, en claro; la orden exacta va debajo, como detalle. */}
      <p className={styles.title}>{permission.what || s.use(permission.tool)}</p>
      <p className={styles.reason}>
        {permission.reason ? (
          <>
            <strong>{s.what}</strong> {permission.reason}
          </>
        ) : (
          s.noReason
        )}
      </p>
      <code className={styles.command} title={s.exactCommand}>
        {permission.command}
      </code>
      {waiting && (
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

/** Lo que pide, en pocas palabras: el plan que propone o el permiso que espera. */
export function permissionSummary(task: Task): string {
  const permission = task.permission;
  if (!permission) return '';
  if (permission.tool === GATE_TOOL) return t.gate.notice;
  return permission.what || t.permission.use(permission.tool);
}

/** El mismo permiso en una línea, con un botón que lleva a donde se responde entero. */
export function PermissionLine({ task, onOpen }: { task: Task; onOpen: (taskId: string) => void }) {
  const gate = task.permission?.tool === GATE_TOOL;
  return (
    <div className={styles.brief} data-testid={`pide-${task.id}`}>
      <span>
        {!gate && `${t.permission.asking}: `}
        {permissionSummary(task)}
      </span>
      <button type="button" onClick={() => onOpen(task.id)}>
        {t.permission.answer}
      </button>
    </div>
  );
}
