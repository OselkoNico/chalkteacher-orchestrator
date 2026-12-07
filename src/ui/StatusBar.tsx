import { boardStatus } from '../core/engine';
import type { CliStatus } from '../core/live';
import type { ClassroomState, TaskStatus } from '../core/types';
import styles from './StatusBar.module.css';

/**
 * Barra de estado de abajo, como en Hermes o VS Code. Con agentes reales
 * enseñará también puertos, actualizaciones de los CLI y contexto.
 */
export function StatusBar({
  state,
  paused,
  clis,
}: {
  state: ClassroomState;
  paused: boolean;
  clis: CliStatus | null;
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
      {clis && (
        <span title="Versión de los CLI instalados">
          codex {clis.codex.version ?? 'no instalado'} · claude{' '}
          {clis.claude.version ?? 'no instalado'}
        </span>
      )}
    </footer>
  );
}
