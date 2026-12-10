import { currentWindow, formatUsd, usageTotals } from '../core/limits';
import { formatTokens, REAL_PROVIDERS, type CliStatus } from '../core/live';
import type { ClassroomState } from '../core/types';
import type { LimitsView } from '../useLimits';
import { ago, LIMIT_SOURCES, LimitLine } from './Limits';
import { LevelSettings } from './LevelSettings';
import type { LevelTable } from '../core/levels';
import styles from './SchoolSettings.module.css';

interface Props {
  state: ClassroomState;
  limits: LimitsView;
  /** Las versiones de los CLI instalados (solo en la app). */
  clis: CliStatus | null;
  /** Tus editores de código instalados y el elegido (solo en la app). */
  editors: { installed: string[]; chosen: string | null } | null;
  onChooseEditor: (app: string) => void;
  /** Qué modelo y esfuerzo usa cada IA en cada nivel de tarea. */
  levels: LevelTable;
  onChangeLevels: (table: LevelTable) => void;
}

/**
 * Los ajustes de la escuela, que valen para todos los proyectos. De momento:
 * tus límites de cada IA con todo detalle, cuánto han gastado los alumnos
 * reales de esta aula (tokens de la tarea, caché y coste) y con qué editor
 * se abre el código.
 */
export function SchoolSettings({
  state,
  limits,
  clis,
  editors,
  onChooseEditor,
  levels,
  onChangeLevels,
}: Props) {
  const providers = REAL_PROVIDERS.map((id) => ({
    id,
    provider: state.providers.find((p) => p.id === id),
  })).filter((row) => row.provider);

  return (
    <section
      className={styles.page}
      aria-label="Ajustes de la escuela"
      data-testid="ajustes-escuela"
    >
      <div className={styles.box}>
        <p className={styles.kicker}>Eres el director de la escuela</p>
        <h3 className={styles.title}>Ajustes de la escuela</h3>

        <h4 className={styles.section}>Límites de uso</h4>
        <p className={styles.note}>
          Salen de lo que cada CLI ya guarda o cuenta en tu ordenador. Leerlos no llama a ningún
          modelo, y si no hay dato pone «sin dato» en vez de inventar un número. Avisa al 80 % y al
          95 %.
        </p>
        {!limits.available && <p className={styles.note}>Solo en la app de escritorio.</p>}
        {limits.available && (
          <div className={styles.cards}>
            {providers.map(({ id, provider }) => {
              const found = limits.snapshot[id];
              return (
                <div key={id} className={styles.card} data-testid={`ajustes-limite-${id}`}>
                  <strong>{provider?.name ?? id}</strong>
                  <LimitLine
                    label="5 horas"
                    window={currentWindow(found?.fiveHour ?? null, limits.now)}
                    now={limits.now}
                    color={provider?.color}
                  />
                  <LimitLine
                    label="Semana"
                    window={currentWindow(found?.weekly ?? null, limits.now)}
                    now={limits.now}
                    color={provider?.color}
                  />
                  <small>
                    {found ? `Dato de ${ago(found.seenAt, limits.now)}. ` : 'Aún sin dato. '}
                    {LIMIT_SOURCES[id]}
                  </small>
                </div>
              );
            })}
          </div>
        )}

        <h4 className={styles.section}>Consumo de los alumnos</h4>
        <p className={styles.note}>
          En esta aula. «Tarea» son los tokens nuevos de entrada más los de salida; «caché», los que
          el modelo relee de su caché, que cuestan mucho menos. El coste es el que estima el CLI:
          Claude Code lo da al terminar cada turno y Codex no lo da.
        </p>
        <table className={styles.table} data-testid="consumo">
          <thead>
            <tr>
              <th>IA</th>
              <th>Tareas</th>
              <th>Tarea</th>
              <th>Caché</th>
              <th>Coste</th>
            </tr>
          </thead>
          <tbody>
            {state.providers.map((provider) => {
              const totals = usageTotals(
                state.tasks.filter((t) => t.providerId === provider.id).map((t) => t.usage),
              );
              return (
                <tr key={provider.id}>
                  <td>
                    <i className={styles.dot} style={{ background: provider.color }} />
                    {provider.name}
                  </td>
                  <td>{totals.tasks}</td>
                  <td>{totals.tasks ? formatTokens(totals.taskTokens) : 'sin dato'}</td>
                  <td>{totals.tasks ? formatTokens(totals.cachedTokens) : 'sin dato'}</td>
                  <td>{totals.costUsd !== null ? formatUsd(totals.costUsd) : 'sin dato'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <h4 className={styles.section}>Modelo y esfuerzo por nivel</h4>
        <p className={styles.note}>
          El profesor solo elige el nivel de cada tarea (bajo, medio o alto). Esta tabla lo traduce
          al modelo y al esfuerzo de cada IA, y la ficha te enseña lo que tocará antes de apuntarla.
          Deja el modelo vacío para usar el de tu CLI. Una tarea que ya ha empezado sigue con lo que
          tenía al lanzarse.
        </p>
        <LevelSettings
          levels={levels}
          onChange={onChangeLevels}
          providers={providers}
          clis={clis}
        />

        <h4 className={styles.section}>Editor de código</h4>
        <p className={styles.note}>
          Con el que se abre el código al pulsar «Abrir en tu editor». Solo salen los que tienes
          instalados.
        </p>
        {editors ? (
          editors.installed.length ? (
            <label className={styles.field}>
              <span>Abrir con</span>
              <select
                data-testid="ajustes-editor"
                value={
                  editors.chosen && editors.installed.includes(editors.chosen) ? editors.chosen : ''
                }
                onChange={(event) => event.target.value && onChooseEditor(event.target.value)}
              >
                <option value="" disabled>
                  Preguntar la primera vez
                </option>
                {editors.installed.map((app) => (
                  <option key={app} value={app}>
                    {app}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className={styles.note}>
              No he encontrado ninguno: el código se abre con su programa de siempre.
            </p>
          )
        ) : (
          <p className={styles.note}>Solo en la app de escritorio.</p>
        )}

        <h4 className={styles.section}>CLI instalados</h4>
        <p className={styles.note}>
          Los alumnos y el profesor usan los CLI oficiales de tu ordenador, con tu suscripción.
        </p>
        {clis ? (
          <table className={styles.table} data-testid="versiones-cli">
            <tbody>
              <tr>
                <td>Codex CLI</td>
                <td>{clis.codex.version ?? 'no instalado'}</td>
                <td>{clis.codex.model ?? 'modelo por defecto'}</td>
              </tr>
              <tr>
                <td>Claude Code</td>
                <td>{clis.claude.version ?? 'no instalado'}</td>
                <td>{clis.claude.model ?? 'modelo por defecto'}</td>
              </tr>
            </tbody>
          </table>
        ) : (
          <p className={styles.note}>Solo en la app de escritorio.</p>
        )}
      </div>
    </section>
  );
}
