import { useState } from 'react';
import type { Classroom } from '../useClassroom';
import type { ClassroomState } from '../core/types';
import { NewTaskForm } from './NewTaskForm';
import styles from './Teacher.module.css';

/** El profesor: la mascota orquestadora. Siempre arriba. */
export function Teacher({ classroom }: { classroom: Classroom }) {
  const { state, paused, setPaused, reset } = classroom;
  const [showForm, setShowForm] = useState(false);

  return (
    <header className={styles.teacher} aria-label="Profesor">
      <div className={styles.row}>
        <div className={styles.mascot} aria-hidden="true">
          🦉
        </div>
        <div className={styles.speech}>
          <h1 className={styles.name}>Profesor Búho</h1>
          <p className={styles.bubble} data-testid="resumen-profesor">
            {summary(state)}
          </p>
        </div>
        <div className={styles.controls}>
          <button type="button" onClick={() => setShowForm((v) => !v)} aria-expanded={showForm}>
            {showForm ? 'Cerrar' : '+ Nueva tarea'}
          </button>
          <button type="button" onClick={() => setPaused(!paused)}>
            {paused ? '▶ Reanudar clase' : '⏸ Pausar clase'}
          </button>
          <button type="button" onClick={reset}>
            ↺ Reiniciar demo
          </button>
        </div>
      </div>
      {showForm && <NewTaskForm classroom={classroom} onDone={() => setShowForm(false)} />}
    </header>
  );
}

function summary(state: ClassroomState): string {
  const count = (status: string) => state.tasks.filter((t) => t.status === status).length;
  const working = count('en_marcha');
  const waiting = count('bloqueada');
  const review = count('en_revision');
  const free = state.agents.filter((a) => a.currentTaskId === null).length;

  const parts = [
    `${working} ${working === 1 ? 'alumno trabajando' : 'alumnos trabajando'}`,
    `${free} ${free === 1 ? 'libre' : 'libres'}`,
  ];
  if (waiting > 0)
    parts.push(`${waiting} ${waiting === 1 ? 'tarea esperando' : 'tareas esperando'}`);
  if (review > 0) parts.push(`${review} para que revises en la pizarra`);
  return parts.join(' · ') + '.';
}
