import { boardStatus } from '../core/engine';
import type { ClassroomState, TaskStatus } from '../core/types';
import type { LimitsView } from '../useLimits';
import { LimitChips } from './Limits';
import styles from './StatusBar.module.css';
import { t } from '../i18n';
import { useAwake } from '../useSystem';

/**
 * Barra de estado de abajo. Con la app, también tus
 * límites de 5 horas de cada IA (y el semanal al pulsar).
 */
export function StatusBar({
  state,
  paused,
  limits,
}: {
  state: ClassroomState;
  paused: boolean;
  /** Tus límites de 5 horas y semanales (solo en la app). */
  limits?: LimitsView;
}) {
  const s = t.statusBar;
  const { awake } = useAwake();
  const count = (status: TaskStatus) => state.tasks.filter((t) => boardStatus(t) === status).length;
  return (
    <footer className={styles.status} data-testid="barra-estado">
      <span className={paused ? styles.idle : styles.ok}>● {paused ? s.paused : s.running}</span>
      <span>{s.working(count('en_marcha'))}</span>
      <span className={count('en_revision') > 0 ? styles.attention : undefined}>
        {s.toReview(count('en_revision'))}
      </span>
      <span>{s.waiting(count('bloqueada'))}</span>
      {awake?.active && (
        <span className={styles.awake} title={s.awakeHint} data-testid="despierto-activo">
          ☕ {s.awake}
        </span>
      )}
      <span className={styles.right}>{s.students(state.agents.length)}</span>
      {limits?.available && (
        <LimitChips snapshot={limits.snapshot} now={limits.now} providers={state.providers} />
      )}
    </footer>
  );
}
