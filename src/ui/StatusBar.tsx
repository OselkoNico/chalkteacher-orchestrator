import { boardStatus } from '../core/engine';
import type { RealProvider, sandboxProblem } from '../core/live';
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
  signedOut = [],
  sandbox = null,
  onSignedOut,
}: {
  state: ClassroomState;
  paused: boolean;
  /** Tus límites de 5 horas y semanales (solo en la app). */
  limits?: LimitsView;
  /** Los CLI instalados que no tienen la sesión iniciada. */
  signedOut?: RealProvider[];
  /** Por qué no pueden trabajar los alumnos Claude (en Windows, los de Codex). */
  sandbox?: ReturnType<typeof sandboxProblem>;
  /** Al pulsar ese aviso: cómo iniciar sesión, en los ajustes. */
  onSignedOut?: () => void;
}) {
  const s = t.statusBar;
  const { awake, setAwake } = useAwake();
  const count = (status: TaskStatus) => state.tasks.filter((t) => boardStatus(t) === status).length;
  return (
    <footer className={styles.status} data-testid="barra-estado">
      <span className={paused ? styles.idle : styles.ok}>● {paused ? s.paused : s.running}</span>
      <span>{s.working(count('en_marcha'))}</span>
      <span className={count('en_revision') > 0 ? styles.attention : undefined}>
        {s.toReview(count('en_revision'))}
      </span>
      <span>{s.waiting(count('bloqueada'))}</span>
      {signedOut.map((id) => (
        <button
          type="button"
          key={id}
          className={styles.signedOut}
          title={s.signedOutHint}
          onClick={onSignedOut}
          data-testid={`sin-sesion-${id}`}
        >
          {s.signedOut(state.providers.find((p) => p.id === id)?.name ?? id)}
        </button>
      ))}
      {sandbox && (
        <button
          type="button"
          className={styles.signedOut}
          title={
            sandbox === 'windows'
              ? s.noStudentsHint
              : sandbox === 'windows-setup'
                ? s.setupSandboxHint
                : s.noSandboxHint
          }
          onClick={onSignedOut}
          data-testid="sin-sandbox"
        >
          {sandbox === 'windows'
            ? s.noStudents
            : sandbox === 'windows-setup'
              ? s.setupSandbox
              : s.noSandbox}
        </button>
      )}
      <span className={styles.right}>{s.students(state.agents.length)}</span>
      {awake && (
        <button
          type="button"
          className={awake.active ? `${styles.coffee} ${styles.coffeeOn}` : styles.coffee}
          aria-pressed={awake.active}
          title={awake.active ? s.awakeOnHint : s.awakeOffHint}
          onClick={() => void setAwake(!awake.active)}
          data-testid="cafe"
        >
          <CoffeeCup />
          <span>{awake.active ? s.awakeOn : s.awakeOff}</span>
        </button>
      )}
      {limits?.available && (
        <LimitChips snapshot={limits.snapshot} now={limits.now} providers={state.providers} />
      )}
    </footer>
  );
}

/** La taza de café, a tiza: con vapor cuando el Mac se mantiene despierto. */
function CoffeeCup() {
  return (
    <svg
      className={styles.cup}
      viewBox="0 0 16 16"
      width="13"
      height="13"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path className={styles.steam} d="M5 1.5c-.8.9.8 1.6 0 2.5M8 1.5c-.8.9.8 1.6 0 2.5" />
      <path d="M2.5 6h9v4a4 4 0 0 1-4 4h-1a4 4 0 0 1-4-4z" />
      <path d="M11.5 7.5h1a1.7 1.7 0 0 1 0 3.4h-1.2" />
    </svg>
  );
}
