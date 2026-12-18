import type { Classroom } from '../useClassroom';
import { pref } from '../prefs';
import styles from './TopBar.module.css';
import { t } from '../i18n';

/**
 * Barra de arriba: la marca y los mandos de toda la clase. Pausar vive aquí
 * porque afecta a todos, no solo al profesor.
 */
export function TopBar({
  classroom,
  children,
  schoolOpen = false,
  onSchool,
}: {
  children?: import('react').ReactNode;
  classroom: Classroom;
  /** Si están abiertos los ajustes de la escuela. */
  schoolOpen?: boolean;
  onSchool?: () => void;
}) {
  const { paused, setPaused } = classroom;
  const s = t.topBar;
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
        Chalkteacher{' '}
        <small
          style={{
            maxWidth: '12vw',
            overflow: 'hidden',
            whiteSpace: 'nowrap',
            textOverflow: 'ellipsis',
          }}
        >
          {pref('room:' + classroom.real.repo) || classroom.real.repo?.split('/').at(-1)}
        </small>
      </h1>
      {children}
      <div className={styles.controls}>
        <button
          type="button"
          className={paused ? styles.chip : `${styles.chip} ${styles.on}`}
          aria-pressed={!paused}
          onClick={() => setPaused(!paused)}
          title={paused ? s.resumeClass : s.pauseClass}
        >
          <span className={styles.led} aria-hidden="true" />
          {paused ? s.pausedChip : s.runningChip}
        </button>
        {onSchool && (
          <button
            type="button"
            className={schoolOpen ? `${styles.chip} ${styles.on}` : styles.chip}
            aria-pressed={schoolOpen}
            onClick={onSchool}
            title={s.settingsHint}
            data-testid="abrir-ajustes-escuela"
          >
            {s.settings}
          </button>
        )}
      </div>
    </header>
  );
}
