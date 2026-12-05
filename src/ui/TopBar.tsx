import type { Classroom } from '../useClassroom';
import styles from './TopBar.module.css';

/**
 * Barra de arriba: la marca y los mandos de toda la clase. Pausar y reiniciar
 * viven aquí porque afectan a todos, no solo al profesor.
 */
export function TopBar({ classroom }: { classroom: Classroom }) {
  const { paused, setPaused, reset } = classroom;
  return (
    <header className={styles.top}>
      <h1 className={styles.brand}>
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="var(--tiza-amarilla)"
          strokeWidth="1.8"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <rect x="3" y="5" width="18" height="12" rx="2" />
          <path d="M7 21h10M8 10l3 2-3 2M13 14h3" />
        </svg>
        Chalkteacher
      </h1>
      <div className={styles.controls}>
        <button
          type="button"
          className={paused ? styles.chip : `${styles.chip} ${styles.on}`}
          aria-pressed={!paused}
          onClick={() => setPaused(!paused)}
          title={paused ? 'Reanudar la clase' : 'Pausar la clase'}
        >
          <span className={styles.led} aria-hidden="true" />
          {paused ? 'Clase en pausa · ▶ Reanudar' : 'Clase en marcha · ⏸ Pausar'}
        </button>
        <button type="button" className={styles.chip} onClick={reset} title="Reiniciar demo">
          ↺ Reiniciar
        </button>
      </div>
    </header>
  );
}
