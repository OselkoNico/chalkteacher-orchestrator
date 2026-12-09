import { boardStatus } from '../core/engine';
import type { CliStatus } from '../core/live';
import type { ClassroomState, TaskStatus } from '../core/types';
import type { LimitsView } from '../useLimits';
import { LimitChips } from './Limits';
import styles from './StatusBar.module.css';

/**
 * Barra de estado de abajo, como en Hermes o VS Code. Con la app, también tus
 * límites de 5 horas de cada IA (y el semanal al pulsar), como en Orca.
 */
export function StatusBar({
  state,
  paused,
  clis,
  limits,
}: {
  state: ClassroomState;
  paused: boolean;
  clis: CliStatus | null;
  /** Tus límites de 5 horas y semanales (solo en la app). */
  limits?: LimitsView;
}) {
  const realCount = state.agents.filter((a) => a.real).length;
  const count = (status: TaskStatus) => state.tasks.filter((t) => boardStatus(t) === status).length;
  return (
    <footer className={styles.status} data-testid="barra-estado">
      <span className={paused ? styles.idle : styles.ok}>
        ● {paused ? 'Clase en pausa' : 'Clase en marcha'}
      </span>
      <span>{count('en_marcha')} en marcha</span>
      <span className={count('en_revision') > 0 ? styles.attention : undefined}>
        {count('en_revision')} para revisar
      </span>
      <span>{count('bloqueada')} esperando</span>
      <span className={styles.right}>
        {realCount > 0 ? `${realCount} alumnos reales` : 'Alumnos simulados'}
      </span>
      {limits?.available && (
        <LimitChips snapshot={limits.snapshot} now={limits.now} providers={state.providers} />
      )}
      {clis && (
        <span title="Versión de los CLI instalados">
          codex {clis.codex.version ?? 'no instalado'} · claude{' '}
          {clis.claude.version ?? 'no instalado'}
        </span>
      )}
    </footer>
  );
}
