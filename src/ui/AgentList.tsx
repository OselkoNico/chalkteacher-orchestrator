import { activeNotices } from '../core/notices';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { AGENT_STATUS_LABELS, agentStatus, boardStatus } from '../core/engine';
import { agentLabel, agentModel, lastModel, taskEffort, type CliStatus } from '../core/live';
import type { RealAgents } from '../useRealAgents';
import type { Agent, ClassroomState, Task, TaskStatus } from '../core/types';
import { Avatar } from './Avatar';
import { PHASE_LABELS, taskPhase } from '../core/delivery';
import { teacherTitle, type TeacherAnimal } from '../core/teacherBrain';
import { describeUsage } from '../core/limits';
import styles from './AgentList.module.css';
import { t } from '../i18n';
import { studentName } from '../core/avatars';
import { parseGithubSource } from '../core/github';
import { MAX_TEACHERS, projectName, teacherCount, type ClassroomInfo } from '../core/classrooms';

const s = t.agentList;

/** Qué se ve en el centro: el chat del profesor, la pizarra o un alumno (su id). */
export type View = 'profesor' | 'pizarra' | 'ajustes' | 'escuela' | 'alumnos' | (string & {});

interface Props {
  state: ClassroomState;
  view: View;
  onSelect: (view: View) => void;
  /** Los alumnos reales: el modelo de cada CLI y el proyecto donde trabajan. */
  real?: RealAgents;
  /** El profesor de este proyecto. Sin contratar todavía, el búho de siempre. */
  teacher?: { animal: TeacherAnimal } | null;
  /** Si se puede ajustar el profesor (en la app, con proyecto). */
  canConfigure?: boolean;
  /** El proyecto aún no tiene profesor: hay que contratarlo. */
  vacant?: boolean;
  /** Trasladar al profesor a otro proyecto (o elegir el primero). */
  onTransfer?: () => void;
  /** Clonar un repositorio de GitHub y entrar en él. */
  onClone?: (source: string) => Promise<void>;
  /** Por qué no se ha podido trasladar, si no se ha podido. */
  transferError?: string | null;
  /** Las aulas con profesor: la actual y las demás. */
  classrooms?: ClassroomInfo[];
  onOpenClassroom?: (path: string) => void;
  /** Contratar a otro profesor; su proyecto se elige después. */
  onNewTeacher?: () => void;
}

/**
 * Barra lateral: el profesor siempre el primero; debajo,
 * la pizarra en miniatura y los alumnos en el orden del array, que nunca se
 * reordena.
 */
export function AgentList({
  state,
  view,
  onSelect,
  real,
  teacher = null,
  canConfigure = false,
  vacant = false,
  onTransfer,
  onClone,
  transferError = null,
  classrooms = [],
  onOpenClassroom,
  onNewTeacher,
}: Props) {
  const others = classrooms.filter((c) => !c.current && c.animal !== null);
  const vacation = classrooms.find((c) => c.current)?.vacation ?? false;
  const canOpenMore = real?.available === true && teacherCount(classrooms) < MAX_TEACHERS;
  const clis = real?.clis ?? null;
  const waiting = activeNotices(state).length;
  const project = real?.available ? (
    <ProjectSection
      real={real}
      onTransfer={onTransfer ?? (() => void real.chooseRepo())}
      onClone={onClone ?? (async (source) => void (await real.cloneRepo(source)))}
      error={transferError}
    />
  ) : null;
  return (
    <nav className={styles.sidebar} aria-label={s.label}>
      {vacant ? (
        <div className={styles.vacant} data-testid="se-busca-profesor">
          <span className={styles.owl}>
            <WantedSign />
          </span>
          <span className={styles.body}>
            <span className={styles.teacherName}>{s.wanted}</span>
            <span className={styles.sub}>{s.noTeacherYet}</span>
          </span>
          <button type="button" className={styles.hireButton} onClick={() => onSelect('ajustes')}>
            {s.hire}
          </button>
          {project}
        </div>
      ) : (
        <div className={styles.teacherBox}>
          <button
            type="button"
            className={styles.teacher}
            aria-current={view === 'profesor' ? 'page' : undefined}
            onClick={() => onSelect('profesor')}
          >
            <span className={styles.owl}>
              <Avatar animal={teacher?.animal ?? 'buho'} size={44} />
              {/* Avisos sin responder en su chat: se ven desde cualquier otra vista. */}
              {waiting > 0 && view !== 'profesor' && (
                <span
                  className={styles.noticeBadge}
                  data-testid="avisos-profesor"
                  title={s.noticesHint(waiting)}
                >
                  {waiting}
                </span>
              )}
            </span>
            <span className={styles.body}>
              <span className={styles.teacherName}>{teacherTitle(teacher)}</span>
              <span className={styles.sub} data-testid="resumen-profesor">
                <span className={styles.pulse} aria-hidden="true" />
                {vacation ? s.onVacation : summary(state)}
              </span>
            </span>
          </button>
          {canConfigure && (
            <button
              type="button"
              className={styles.gear}
              aria-label={s.teacherSettings}
              title={s.teacherSettingsHint}
              aria-current={view === 'ajustes' ? 'page' : undefined}
              onClick={() => onSelect('ajustes')}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
              </svg>
            </button>
          )}
          {project}
        </div>
      )}

      {(others.length > 0 || canOpenMore) && (
        <div className={styles.classrooms} data-testid="otras-aulas">
          {others.length > 0 && <span className={styles.classroomsTitle}>{s.otherClassrooms}</span>}
          {others.map((c) => {
            const title = teacherTitle({ animal: c.animal ?? 'buho' });
            const project = projectName(c.path);
            return (
              <button
                key={c.path}
                type="button"
                className={styles.classroom}
                title={s.openClassroom(title, project)}
                onClick={() => onOpenClassroom?.(c.path)}
              >
                <Avatar animal={c.animal ?? 'buho'} size={28} />
                <span className={styles.body}>
                  <span className={styles.classroomName}>{title}</span>
                  <span className={styles.sub}>
                    {project}
                    {c.vacation ? ` · ${s.onVacation}` : ''}
                  </span>
                </span>
              </button>
            );
          })}
          {canOpenMore && onNewTeacher && (
            <button
              type="button"
              className={styles.newClassroom}
              title={s.newTeacherHint}
              onClick={onNewTeacher}
            >
              {s.newTeacher}
            </button>
          )}
        </div>
      )}

      <MiniBoard state={state} current={view === 'pizarra'} onSelect={() => onSelect('pizarra')} />
      <div className={styles.trays}>
        <TrayButton
          icon={<ChestIcon />}
          label={s.ideas}
          count={state.tasks.filter((t) => t.status === 'idea' && !t.archived).length}
          detail={s.ideasDetail}
          current={view === 'ideas'}
          onSelect={() => onSelect('ideas')}
        />
        <TrayButton
          icon={<ClockIcon />}
          label={s.scheduled}
          count={
            state.tasks.filter((t) => t.status === 'programada' && !t.archived).length +
            state.automations.filter((a) => a.enabled).length
          }
          detail={nextScheduled(state)}
          current={view === 'programadas'}
          onSelect={() => onSelect('programadas')}
        />
      </div>

      <h2 className={styles.heading}>
        <span>{s.students}</span>
        <span className={styles.headingTools}>
          {s.seats(state.agents.length)}
          <button
            type="button"
            className={styles.pick}
            aria-current={view === 'alumnos' ? 'page' : undefined}
            onClick={() => onSelect('alumnos')}
            title={s.pickHint}
          >
            {s.pick}
          </button>
        </span>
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
    </nav>
  );
}

/** Columnas de la pizarra agrupadas para que quepan en la barra. */
const MINI_COLUMNS: { label: string; statuses: TaskStatus[] }[] = [
  { label: s.miniColumns.ready, statuses: ['lista'] },
  { label: s.miniColumns.working, statuses: ['en_marcha'] },
  { label: s.miniColumns.blocked, statuses: ['bloqueada'] },
  { label: s.miniColumns.review, statuses: ['en_revision'] },
];

const nextFormat = new Intl.DateTimeFormat(t.locale, {
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

/** Cuándo arranca la próxima programada. */
function nextScheduled(state: ClassroomState): string {
  // Lo próximo que suena: una programada o una automatización.
  const times = [
    ...state.tasks
      .filter((t) => t.status === 'programada' && !t.archived)
      .map((t) => t.scheduledAt),
    ...state.automations.filter((a) => a.enabled).map((a) => a.nextRunAt),
  ].filter((at): at is number => at !== null);
  const next = times.length > 0 ? Math.min(...times) : null;
  return next === null ? s.noneQueued : nextFormat.format(next);
}

/** Un baúl abierto y lleno de cosas, dibujado a tiza. */
function ChestIcon() {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {/* Lo que asoma: una bombilla, un lápiz y una hoja. */}
      <path d="M11.5 12.2c-1.9-1.2-2-4.1-.1-5.3 1.9-1.3 4.4.1 4.4 2.4 0 1.1-.6 1.8-1.2 2.5" />
      <path d="M12 12.6l2.4-.1" />
      <path d="M17.6 12.4l4.6-7.1 1.7 1.1-4.4 6.2" />
      <path d="M8.1 12.3l-.6-3.4 3 .4" opacity=".7" />
      {/* La tapa abierta, echada hacia atrás. */}
      <path d="M5.3 12.8c.2-2.6 1.5-4.9 3.1-6.2" opacity=".6" />
      {/* El cuerpo del baúl, con sus flejes y la cerradura. */}
      <path d="M4.6 13.1l22.9-.2.3 13.6-23 .3z" />
      <path d="M4.7 17.2l22.9-.2" />
      <path d="M10.2 13.1l.1 13.5M21.9 12.9l.1 13.5" opacity=".7" />
      <path d="M14.6 16.1h2.9v3.3h-2.9z" />
    </svg>
  );
}

/** Un reloj de pared a tiza, con las agujas a punto de dar la hora. */
function ClockIcon() {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M16.2 5.1c6.2-.2 11 4.6 10.8 10.9-.1 6-5 10.8-11 10.7-6-.1-10.6-5-10.5-11 .1-5.9 4.8-10.4 10.7-10.6z" />
      <path d="M16 5.6v2M16 24.3v2M5.6 16h2M24.4 16h2" opacity=".7" />
      <path d="M16 16.2l.1-6.4" />
      <path d="M16 16.2l4.4 2.7" />
      <circle cx="16" cy="16.1" r=".9" fill="currentColor" />
      {/* Las campanas de arriba: lo programado suena solo. */}
      <path d="M7.2 7.4c-.9-1.6.2-3.5 2-3.6M24.8 7.4c.9-1.6-.2-3.5-2-3.6" opacity=".7" />
    </svg>
  );
}

/** Una bandeja aparte de la pizarra (ideas o programadas), con su contador. */
function TrayButton({
  icon,
  label,
  count,
  detail,
  current,
  onSelect,
}: {
  icon: ReactNode;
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
      <span className={styles.trayIcon} aria-hidden="true">
        {icon}
      </span>
      <span className={styles.trayBody}>
        <span className={styles.trayHead}>
          <span>{label}</span>
          <span className={count === 0 ? styles.zero : styles.trayCount}>{count}</span>
        </span>
        <small>{count === 0 ? s.empty : detail}</small>
      </span>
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
    MINI_COLUMNS.some((c) => c.statuses.includes(boardStatus(t))),
  ).length;
  return (
    <button
      type="button"
      className={styles.mini}
      aria-current={current ? 'page' : undefined}
      onClick={onSelect}
    >
      <span className={styles.miniHead}>
        <span>{s.board}</span>
        <small>{s.tasks(open)}</small>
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
              (t) => t.providerId === provider.id && c.statuses.includes(boardStatus(t)),
            ).length;
            return (
              <span
                key={`${provider.id}-${c.label}`}
                className={
                  n === 0
                    ? styles.zero
                    : c.statuses.includes('en_revision')
                      ? styles.review
                      : undefined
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
 * El proyecto del profesor, dentro de su recuadro: cada profesor trabaja en
 * uno. Trasladarlo guarda la pizarra y la memoria de este y trae las del otro.
 */
function ProjectSection({
  real,
  onTransfer,
  onClone,
  error,
}: {
  real: RealAgents;
  onTransfer: () => void;
  onClone: (source: string) => Promise<void>;
  error: string | null;
}) {
  const name = real.repo?.split('/').filter(Boolean).pop();
  const [cloning, setCloning] = useState<'off' | 'form' | 'busy'>('off');
  const [source, setSource] = useState('');
  const valid = parseGithubSource(source) !== null;
  return (
    <div className={styles.project} data-testid="repositorio">
      <span className={styles.projectName} title={real.repo ?? undefined}>
        <span className={styles.projectIcon} aria-hidden="true">
          ▤
        </span>
        {name ?? s.noProject}
      </span>
      {real.repoError && <span className={styles.projectPath}>{real.repoError}</span>}
      <button
        type="button"
        className={styles.projectButton}
        title={real.repo ? s.changeProjectHint : s.chooseRepoHint}
        onClick={onTransfer}
      >
        {real.repo ? s.transfer : s.chooseProject}
      </button>
      {cloning === 'off' ? (
        <button
          type="button"
          className={styles.projectButton}
          title={s.cloneHint}
          onClick={() => setCloning('form')}
        >
          {s.clone}
        </button>
      ) : (
        <form
          className={styles.clone}
          data-testid="clonar-github"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid || cloning === 'busy') return;
            setCloning('busy');
            onClone(source.trim())
              .catch(() => undefined)
              .finally(() => {
                setCloning('off');
                setSource('');
              });
          }}
        >
          <input
            aria-label={s.cloneLabel}
            placeholder={s.clonePlaceholder}
            value={source}
            maxLength={300}
            spellCheck={false}
            autoFocus
            disabled={cloning === 'busy'}
            onChange={(e) => setSource(e.target.value)}
          />
          {source.trim() !== '' && !valid && (
            <span className={styles.projectBlocked}>{s.cloneInvalid}</span>
          )}
          <span className={styles.cloneNote}>{s.cloneNote}</span>
          <span className={styles.cloneActions}>
            <button
              type="submit"
              className={styles.projectButton}
              disabled={!valid || cloning === 'busy'}
            >
              {cloning === 'busy' ? s.cloning : s.cloneGo}
            </button>
            <button
              type="button"
              className={styles.projectButton}
              disabled={cloning === 'busy'}
              onClick={() => {
                setCloning('off');
                setSource('');
              }}
            >
              {s.cloneCancel}
            </button>
          </span>
        </form>
      )}
      {error && (
        <span className={styles.projectBlocked} role="status">
          {error}
        </span>
      )}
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
  // En qué anda, deducido de sus herramientas: sin gastar tokens.
  const phase = task ? taskPhase(task) : null;
  const seen = lastModel(state.tasks, agent.id);
  const model = agentModel(agent, clis, task?.model ?? null, seen);

  return (
    <li data-testid={`alumno-${agent.id}`}>
      <button
        type="button"
        className={styles.student}
        style={{ '--ia': provider?.color ?? agent.color } as CSSProperties}
        aria-current={current ? 'page' : undefined}
        aria-label={s.seat(seat, studentName(agent))}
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
          <Avatar animal={agent.animal} size={36} />
          <i className={styles.dot} data-status={status} />
        </span>
        <span className={styles.body}>
          <span className={styles.nameRow}>
            <span>{studentName(agent)}</span>
            <span className={styles.provider}>{provider?.name ?? agent.providerId}</span>
          </span>
          <span className={styles.studentSub}>
            <span>
              <span data-testid="estado-alumno">{AGENT_STATUS_LABELS[status]}</span>
              {phase && (
                <span className={styles.phase} data-testid="fase-alumno">
                  {' '}
                  · {PHASE_LABELS[phase]}
                </span>
              )}
            </span>
            <span className={styles.detail}>{task ? `${task.id} ${task.title}` : model}</span>
          </span>
          {task && <Spend providerId={agent.providerId} task={task} />}
        </span>
        {task && <Ring value={task.progress} />}
      </button>
    </li>
  );
}

/** Lo que lleva gastado en su tarea, en vivo: tokens de la tarea, caché y coste. */
function Spend({ providerId, task }: { providerId: string; task: Task }) {
  const spent = describeUsage(providerId, task.usage, task.status === 'en_marcha');
  return (
    <span className={styles.spend} data-testid="gasto-alumno">
      {spent.task} · {spent.cache} · {spent.cost}
    </span>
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
  const count = (status: string) => state.tasks.filter((t) => boardStatus(t) === status).length;
  const parts = [s.working(count('en_marcha'))];
  const waiting = count('bloqueada');
  if (waiting > 0) parts.push(s.waiting(waiting));
  return parts.join(' · ');
}

/** Un cartel de «Se busca» colgado de un clavo, a tiza: el puesto de profesor está libre. */
function WantedSign() {
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 32 32"
      fill="none"
      stroke="var(--tiza)"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="16" cy="4.5" r="1" fill="var(--tiza)" stroke="none" />
      <path d="M16 5 8 12M16 5l8 7" />
      <rect x="5" y="12" width="22" height="15" rx="1.5" />
      <path
        d="M13.5 17a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.1.9-1.1 1.6v.4"
        stroke="var(--tiza-amarilla)"
      />
      <circle cx="16" cy="24" r="0.9" fill="var(--tiza-amarilla)" stroke="none" />
    </svg>
  );
}
