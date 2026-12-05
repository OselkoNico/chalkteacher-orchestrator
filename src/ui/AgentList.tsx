import type { CSSProperties } from 'react';
import { AGENT_STATUS_LABELS, agentStatus } from '../core/engine';
import type { Agent, ClassroomState } from '../core/types';
import type { Classroom } from '../useClassroom';
import styles from './AgentList.module.css';

/** Qué se ve en el centro: el chat del profesor, la pizarra o un alumno (su id). */
export type View = 'profesor' | 'pizarra' | (string & {});

interface Props {
  classroom: Classroom;
  view: View;
  onSelect: (view: View) => void;
}

/**
 * Barra lateral, como en Orca o Hermes: el profesor siempre el primero, con
 * los mandos de la clase; debajo, la pizarra en su propio bloque y los alumnos en el orden del
 * array, que nunca se reordena.
 */
export function AgentList({ classroom, view, onSelect }: Props) {
  const { state, paused, setPaused, reset } = classroom;
  const reviewCount = state.tasks.filter((t) => t.status === 'en_revision').length;

  return (
    <nav className={styles.sidebar} aria-label="Agentes">
      <h1 className={styles.brand}>Chalkteacher</h1>

      <section className={styles.teacher} aria-label="Profesor">
        <button
          type="button"
          className={styles.row}
          aria-current={view === 'profesor' ? 'page' : undefined}
          onClick={() => onSelect('profesor')}
        >
          <span className={styles.animal} aria-hidden="true">
            🦉
          </span>
          <span className={styles.body}>
            <span className={styles.teacherName}>Profesor Búho</span>
            <span className={styles.sub} data-testid="resumen-profesor">
              {summary(state)}
            </span>
          </span>
        </button>
        <div className={styles.controls}>
          <button type="button" onClick={() => setPaused(!paused)}>
            {paused ? '▶ Reanudar' : '⏸ Pausar'}
          </button>
          <button type="button" onClick={reset} title="Reiniciar demo">
            ↺ Reiniciar
          </button>
        </div>
      </section>

      <section className={styles.board} aria-label="Pizarra">
        <button
          type="button"
          className={styles.row}
          aria-current={view === 'pizarra' ? 'page' : undefined}
          onClick={() => onSelect('pizarra')}
        >
          <span className={styles.icon} aria-hidden="true">
            ▦
          </span>
          <span className={styles.body}>Pizarra</span>
          {reviewCount > 0 && (
            <span className={styles.badge} title="Tareas para revisar">
              {reviewCount}
            </span>
          )}
        </button>
      </section>

      <h2 className={styles.heading}>Alumnos</h2>
      <ol className={styles.seats} data-testid="pupitres">
        {state.agents.map((agent, index) => (
          <StudentRow
            key={agent.id}
            agent={agent}
            seat={index + 1}
            state={state}
            current={view === agent.id}
            onSelect={() => onSelect(agent.id)}
          />
        ))}
      </ol>
    </nav>
  );
}

function StudentRow({
  agent,
  seat,
  state,
  current,
  onSelect,
}: {
  agent: Agent;
  seat: number;
  state: ClassroomState;
  current: boolean;
  onSelect: () => void;
}) {
  const provider = state.providers.find((p) => p.id === agent.providerId);
  const task = state.tasks.find((t) => t.id === agent.currentTaskId);
  const status = agentStatus(state, agent);

  return (
    <li data-testid={`alumno-${agent.id}`}>
      <button
        type="button"
        className={styles.row}
        style={{ '--accent': provider?.color ?? agent.color } as CSSProperties}
        aria-current={current ? 'page' : undefined}
        aria-label={`Pupitre ${seat}: ${agent.name}`}
        onClick={onSelect}
      >
        <span className={styles.animal} aria-hidden="true">
          {agent.animal}
        </span>
        <span className={styles.body}>
          <span className={styles.nameRow}>
            <span>{agent.name}</span>
            <span className={styles.provider} style={{ color: provider?.color }}>
              {provider?.name ?? agent.providerId}
            </span>
          </span>
          <span className={styles.model}>
            {agent.model} · {agent.effort}
          </span>
          <span className={styles.sub}>
            <span className={styles.dot} data-status={status} aria-hidden="true" />
            <span data-testid="estado-alumno">{AGENT_STATUS_LABELS[status]}</span>
            {task && (
              <span>
                {' '}
                · {task.id} · {task.progress} %
              </span>
            )}
          </span>
        </span>
      </button>
    </li>
  );
}

function summary(state: ClassroomState): string {
  const count = (status: string) => state.tasks.filter((t) => t.status === status).length;
  const parts = [`${count('en_marcha')} trabajando`];
  const waiting = count('bloqueada');
  if (waiting > 0) parts.push(`${waiting} esperando`);
  return parts.join(' · ');
}
