import { useEffect, useRef } from 'react';
import { studentTranscript } from '../core/transcript';
import type { Agent, ClassroomState } from '../core/types';
import styles from './StudentTranscript.module.css';

const TOOL_ICONS = { Leer: '📖', Editar: '✏️', Terminal: '⌨️' } as const;

/**
 * Lo que está haciendo un alumno, en vivo y en solo lectura, como la
 * conversación de un agente en la app de Claude o de Codex.
 */
export function StudentTranscript({ state, agent }: { state: ClassroomState; agent: Agent }) {
  const entries = studentTranscript(state, agent.id);
  const task = state.tasks.find((t) => t.id === agent.currentTaskId);
  const listRef = useRef<HTMLOListElement>(null);

  // Sigue el final de la transcripción mientras el alumno trabaja.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [entries.length]);

  return (
    <section className={styles.transcript} aria-label={`Lo que hace ${agent.name}`}>
      <ol ref={listRef} className={styles.entries} data-testid="transcripcion">
        {entries.length === 0 && (
          <li className={styles.empty}>
            {agent.name} todavía no ha hecho nada. Cuando el profesor le dé una tarea, aquí verás lo
            que va haciendo.
          </li>
        )}
        {entries.map((entry) =>
          entry.kind === 'mensaje' ? (
            <li key={entry.key} className={styles.message}>
              <span className={styles.avatar} aria-hidden="true">
                {agent.animal}
              </span>
              <p>{entry.text}</p>
            </li>
          ) : (
            <li key={entry.key} className={styles.tool} data-tool={entry.tool}>
              <span aria-hidden="true">{TOOL_ICONS[entry.tool]}</span>
              <span className={styles.toolName}>{entry.tool}</span>
              <code className={styles.target}>{entry.target}</code>
              <span className={styles.detail}>{entry.detail}</span>
            </li>
          ),
        )}
        {task && (
          <li className={styles.working} data-testid="trabajando">
            <span className={styles.pulse} style={{ background: agent.color }} aria-hidden="true" />
            Trabajando en {task.id}… {task.progress} %
          </li>
        )}
      </ol>
      <p className={styles.footer}>Solo lectura. Las órdenes se le dan al profesor.</p>
    </section>
  );
}
