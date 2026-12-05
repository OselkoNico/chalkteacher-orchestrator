import type { LogEntry } from '../core/types';
import styles from './ActionLog.module.css';

const timeFormat = new Intl.DateTimeFormat('es-ES', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** Registro de acciones: lo más reciente arriba. */
export function ActionLog({ log }: { log: LogEntry[] }) {
  const latestFirst = [...log].reverse();
  return (
    <section className={styles.log} aria-label="Registro de acciones">
      <h2 className={styles.title}>Registro</h2>
      <ol className={styles.list} aria-live="polite">
        {latestFirst.map((entry) => (
          <li key={entry.id} className={styles[entry.kind]}>
            <time className={styles.time}>{timeFormat.format(entry.at)}</time> {entry.text}
          </li>
        ))}
      </ol>
    </section>
  );
}
