import type { ClassroomState, TaskStatus } from '../core/types';
import styles from './StatusBar.module.css';

/**
 * Barra de estado de abajo, como en Hermes o VS Code. Con agentes reales
 * enseñará también puertos, actualizaciones de los CLI y contexto.
 */
export function StatusBar({ state, paused }: { state: ClassroomState; paused: boolean }) {
  const count = (status: TaskStatus) => state.tasks.filter((t) => t.status === status).length;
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
      <span className={styles.right}>Alumnos simulados</span>
    </footer>
  );
}
