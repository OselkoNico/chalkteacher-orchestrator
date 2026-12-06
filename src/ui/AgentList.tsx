import type { CSSProperties } from 'react';
import { AGENT_STATUS_LABELS, agentStatus } from '../core/engine';
import {
  agentLabel,
  agentModel,
  formatTokens,
  lastModel,
  taskEffort,
  type CliStatus,
} from '../core/live';
import type { RealAgents } from '../useRealAgents';
import type { Agent, ClassroomState, TaskStatus } from '../core/types';
import { Owl } from './Owl';
import styles from './AgentList.module.css';

/** Qué se ve en el centro: el chat del profesor, la pizarra o un alumno (su id). */
export type View = 'profesor' | 'pizarra' | (string & {});

interface Props {
  state: ClassroomState;
  view: View;
  onSelect: (view: View) => void;
  /** Los alumnos reales: el modelo de cada CLI y el proyecto donde trabajan. */
  real?: RealAgents;
}

/**
 * Barra lateral, como en Orca o Hermes: el profesor siempre el primero; debajo,
 * la pizarra en miniatura y los alumnos en el orden del array, que nunca se
 * reordena.
 */
export function AgentList({ state, view, onSelect, real }: Props) {
  const clis = real?.clis ?? null;
  return (
    <nav className={styles.sidebar} aria-label="Agentes">
      <button
        type="button"
        className={styles.teacher}
        aria-current={view === 'profesor' ? 'page' : undefined}
        onClick={() => onSelect('profesor')}
      >
        <span className={styles.owl}>
          <Owl />
        </span>
        <span className={styles.body}>
          <span className={styles.teacherName}>Profesor Búho</span>
          <span className={styles.sub} data-testid="resumen-profesor">
            <span className={styles.pulse} aria-hidden="true" />
            {summary(state)}
          </span>
        </span>
      </button>

      {real?.available && <ProjectPicker real={real} />}

      <MiniBoard state={state} current={view === 'pizarra'} onSelect={() => onSelect('pizarra')} />
      <div className={styles.trays}>
        <TrayButton
          label="Baúl de ideas"
          count={state.tasks.filter((t) => t.status === 'idea' && !t.archived).length}
          detail="sin arrancar"
          current={view === 'ideas'}
          onSelect={() => onSelect('ideas')}
        />
        <TrayButton
          label="Programadas"
          count={state.tasks.filter((t) => t.status === 'programada' && !t.archived).length}
          detail={nextScheduled(state)}
          current={view === 'programadas'}
          onSelect={() => onSelect('programadas')}
        />
      </div>

      <h2 className={styles.heading}>
        <span>Alumnos</span>
        <span>{state.agents.length} pupitres</span>
      </h2>
      <ol className={styles.seats} data-testid="pupitres">
        {state.agents.map((agent, index) => (
          <StudentRow
            key={agent.id}
            agent={agent}
            seat={index + 1}
            state={state}
            clis={clis}
            current={view === agent.id}
            onSelect={() => onSelect(agent.id)}
          />
        ))}
      </ol>

      <UsageBox state={state} />
    </nav>
  );
}

/** Tokens que han gastado los alumnos reales de cada IA en esta aula. */
function UsageBox({ state }: { state: ClassroomState }) {
  const rows = state.providers
    .map((provider) => {
      const tasks = state.tasks.filter((t) => t.providerId === provider.id && t.usage);
      const tokens = tasks.reduce(
        (n, t) =>
          n + (t.usage ? t.usage.inputTokens + t.usage.cachedTokens + t.usage.outputTokens : 0),
        0,
      );
      return { provider, tokens };
    })
    .filter((row) => row.tokens > 0);
  if (rows.length === 0) return null;
  const max = Math.max(...rows.map((r) => r.tokens));

  return (
    <section className={styles.usage} aria-label="Consumo" data-testid="consumo">
      <h2 className={styles.heading}>
        <span>Consumo de los alumnos reales</span>
      </h2>
      {rows.map(({ provider, tokens }) => (
        <div key={provider.id} className={styles.usageRow}>
          <span>{provider.name}</span>
          <span className={styles.bar}>
            <i style={{ width: `${(tokens / max) * 100}%`, background: provider.color }} />
          </span>
          <em>{formatTokens(tokens)}</em>
        </div>
      ))}
    </section>
  );
}

/** Columnas de la pizarra agrupadas para que quepan en la barra. */
const MINI_COLUMNS: { label: string; statuses: TaskStatus[] }[] = [
  { label: 'lista', statuses: ['lista'] },
  { label: 'marcha', statuses: ['en_marcha'] },
  { label: 'bloq.', statuses: ['bloqueada'] },
  { label: 'revisar', statuses: ['en_revision'] },
];

const nextFormat = new Intl.DateTimeFormat('es-ES', {
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

/** Cuándo arranca la próxima programada. */
function nextScheduled(state: ClassroomState): string {
  const next = state.tasks
    .filter((t) => t.status === 'programada' && !t.archived && t.scheduledAt !== null)
    .reduce<number | null>((min, t) => Math.min(min ?? Infinity, t.scheduledAt ?? Infinity), null);
  return next === null ? 'ninguna en cola' : `la próxima, ${nextFormat.format(next)}`;
}

/** Una bandeja aparte de la pizarra (ideas o programadas), con su contador. */
function TrayButton({
  label,
  count,
  detail,
  current,
  onSelect,
}: {
  label: string;
  count: number;
  detail: string;
  current: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className={styles.tray}
      aria-current={current ? 'page' : undefined}
      onClick={onSelect}
    >
      <span className={styles.trayHead}>
        <span>{label}</span>
        <span className={count === 0 ? styles.zero : undefined}>{count}</span>
      </span>
      <small>{count === 0 ? 'vacío' : detail}</small>
    </button>
  );
}

/** La pizarra en pequeño: cuántas tareas tiene cada IA en cada columna. */
function MiniBoard({
  state,
  current,
  onSelect,
}: {
  state: ClassroomState;
  current: boolean;
  onSelect: () => void;
}) {
  const open = state.tasks.filter((t) =>
    MINI_COLUMNS.some((c) => c.statuses.includes(t.status)),
  ).length;
  return (
    <button
      type="button"
      className={styles.mini}
      aria-current={current ? 'page' : undefined}
      onClick={onSelect}
    >
      <span className={styles.miniHead}>
        <span>Pizarra</span>
        <small>{open} tareas</small>
      </span>
      <span className={styles.miniGrid} aria-hidden="true">
        <span />
        {MINI_COLUMNS.map((c) => (
          <span key={c.label} className={styles.miniLabel}>
            {c.label}
          </span>
        ))}
        {state.providers.map((provider) => [
          <span key={provider.id} className={styles.miniProvider}>
            {provider.name}
          </span>,
          ...MINI_COLUMNS.map((c) => {
            const n = state.tasks.filter(
              (t) => t.providerId === provider.id && c.statuses.includes(t.status),
            ).length;
            return (
              <span
                key={`${provider.id}-${c.label}`}
                className={
                  n === 0 ? styles.zero : c.label === 'revisar' ? styles.review : undefined
                }
              >
                {n}
              </span>
            );
          }),
        ])}
      </span>
    </button>
  );
}

/**
 * El proyecto (repositorio local) en el que trabaja la clase, junto al
 * profesor: es lo primero que decides y cambia todo lo que hay debajo.
 */
function ProjectPicker({ real }: { real: RealAgents }) {
  const name = real.repo?.split('/').filter(Boolean).pop();
  return (
    <div className={styles.project} data-testid="repositorio">
      <span className={styles.projectIcon} aria-hidden="true">
        ▤
      </span>
      <span className={styles.body}>
        <span className={styles.projectName}>{name ?? 'Sin proyecto'}</span>
        <span className={styles.projectPath} title={real.repo ?? undefined}>
          {real.repoError ?? real.repo ?? 'Elige la carpeta del repositorio'}
        </span>
        <button
          type="button"
          className={styles.projectButton}
          onClick={() => void real.chooseRepo()}
        >
          {real.repo ? 'Cambiar de proyecto…' : 'Elegir proyecto…'}
        </button>
      </span>
    </div>
  );
}

function StudentRow({
  agent,
  seat,
  state,
  clis,
  current,
  onSelect,
}: {
  agent: Agent;
  seat: number;
  state: ClassroomState;
  clis: CliStatus | null;
  current: boolean;
  onSelect: () => void;
}) {
  const provider = state.providers.find((p) => p.id === agent.providerId);
  const task = state.tasks.find((t) => t.id === agent.currentTaskId);
  const status = agentStatus(state, agent);
  const seen = lastModel(state.tasks, agent.id);
  const model = agentModel(agent, clis, task?.model ?? null, seen);

  return (
    <li data-testid={`alumno-${agent.id}`}>
      <button
        type="button"
        className={styles.student}
        style={{ '--ia': provider?.color ?? agent.color } as CSSProperties}
        aria-current={current ? 'page' : undefined}
        aria-label={`Pupitre ${seat}: ${agent.name}`}
        title={agentLabel(
          agent,
          provider?.name,
          clis,
          task?.model ?? null,
          seen,
          task ? taskEffort(task) : null,
        )}
        onClick={onSelect}
      >
        <span className={styles.avatar} aria-hidden="true">
          {agent.animal}
          <i className={styles.dot} data-status={status} />
        </span>
        <span className={styles.body}>
          <span className={styles.nameRow}>
            <span>{agent.name}</span>
            <span className={styles.provider} data-real={agent.real}>
              {provider?.name ?? agent.providerId}
              {agent.real && ' · real'}
            </span>
          </span>
          <span className={styles.studentSub}>
            <span data-testid="estado-alumno">{AGENT_STATUS_LABELS[status]}</span>
            <span className={styles.detail}>{task ? `${task.id} ${task.title}` : model}</span>
          </span>
        </span>
        {task && <Ring value={task.progress} />}
      </button>
    </li>
  );
}

/** Anillo de progreso de la tarea en marcha. */
function Ring({ value }: { value: number }) {
  const r = 8;
  const length = 2 * Math.PI * r;
  return (
    <svg className={styles.ring} viewBox="0 0 22 22" role="img" aria-label={`${value} %`}>
      <circle cx="11" cy="11" r={r} fill="none" stroke="var(--linea-2)" strokeWidth="2.5" />
      <circle
        cx="11"
        cy="11"
        r={r}
        fill="none"
        stroke="var(--tiza-amarilla)"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray={`${(value / 100) * length} ${length}`}
        transform="rotate(-90 11 11)"
      />
    </svg>
  );
}

function summary(state: ClassroomState): string {
  const count = (status: string) => state.tasks.filter((t) => t.status === status).length;
  const parts = [`${count('en_marcha')} trabajando`];
  const waiting = count('bloqueada');
  if (waiting > 0) parts.push(`${waiting} esperando`);
  return parts.join(' · ');
}
