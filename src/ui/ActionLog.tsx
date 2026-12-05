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
    <ol className={styles.list} aria-label="Registro de acciones">
      {latestFirst.map((entry) => (
        <li key={entry.id} className={styles[entry.kind]}>
          <time className={styles.time}>{timeFormat.format(entry.at)}</time>
          <span>{entry.text}</span>
        </li>
      ))}
    </ol>
  );
}
