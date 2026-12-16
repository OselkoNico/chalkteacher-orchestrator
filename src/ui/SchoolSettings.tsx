import { currentWindow, formatUsd, usageTotals } from '../core/limits';
import { formatTokens, REAL_PROVIDERS, type CliStatus } from '../core/live';
import type { ClassroomState } from '../core/types';
import type { LimitsView } from '../useLimits';
import { ago, LIMIT_SOURCES, LimitLine } from './Limits';
import { LevelSettings } from './LevelSettings';
import { PrincipalName } from './PrincipalName';
import type { LevelTable } from '../core/levels';
import styles from './SchoolSettings.module.css';
import { useAwake, useCliUpdates } from '../useSystem';
import { isNewer } from '../core/system';
import type { RealProvider } from '../core/live';
import { changeLanguage, language, LANGUAGES, t, type Language } from '../i18n';

const s = t.schoolSettings;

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
  /** Tras actualizar un CLI, para volver a leer sus versiones. */
  onCliUpdated?: () => void;
}

const CLI_NAMES: Record<RealProvider, string> = { codex: 'Codex CLI', claude: 'Claude Code' };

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
  onCliUpdated = noop,
}: Props) {
  const updates = useCliUpdates(onCliUpdated);
  const { awake, setAwake } = useAwake();
  const providers = REAL_PROVIDERS.map((id) => ({
    id,
    provider: state.providers.find((p) => p.id === id),
  })).filter((row) => row.provider);

  // Cambiar de idioma recarga la ventana: mejor no hacerlo con alumnos trabajando.
  const busy = state.tasks.some((task) => task.status === 'en_marcha');

  return (
    <section className={styles.page} aria-label={s.label} data-testid="ajustes-escuela">
      <div className={styles.box}>
        <p className={styles.kicker}>{s.kicker}</p>
        <h3 className={styles.title}>{s.label}</h3>

        <PrincipalName />

        <h4 className={styles.section}>{s.limits}</h4>
        <p className={styles.note}>{s.limitsNote}</p>
        {!limits.available && <p className={styles.note}>{s.onlyDesktop}</p>}
        {limits.available && (
          <div className={styles.cards}>
            {providers.map(({ id, provider }) => {
              const found = limits.snapshot[id];
              return (
                <div key={id} className={styles.card} data-testid={`ajustes-limite-${id}`}>
                  <strong>{provider?.name ?? id}</strong>
                  <LimitLine
                    label={t.limits.fiveHours}
                    window={currentWindow(found?.fiveHour ?? null, limits.now)}
                    now={limits.now}
                    color={provider?.color}
                  />
                  <LimitLine
                    label={t.limits.week}
                    window={currentWindow(found?.weekly ?? null, limits.now)}
                    now={limits.now}
                    color={provider?.color}
                  />
                  <small>
                    {found ? t.limits.dataFrom(ago(found.seenAt, limits.now)) : t.limits.noDataYet}
                    {LIMIT_SOURCES[id]}
                  </small>
                </div>
              );
            })}
          </div>
        )}

        <h4 className={styles.section}>{s.usage}</h4>
        <p className={styles.note}>{s.usageNote}</p>
        <table className={styles.table} data-testid="consumo">
          <thead>
            <tr>
              <th>{s.columns.ai}</th>
              <th>{s.columns.tasks}</th>
              <th>{s.columns.task}</th>
              <th>{s.columns.cache}</th>
              <th>{s.columns.cost}</th>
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
                  <td>{totals.tasks ? formatTokens(totals.taskTokens) : s.noData}</td>
                  <td>{totals.tasks ? formatTokens(totals.cachedTokens) : s.noData}</td>
                  <td>{totals.costUsd !== null ? formatUsd(totals.costUsd) : s.noData}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <h4 className={styles.section}>{s.levels}</h4>
        <p className={styles.note}>{s.levelsNote}</p>
        <LevelSettings
          levels={levels}
          onChange={onChangeLevels}
          providers={providers}
          clis={clis}
        />

        <h4 className={styles.section}>{s.language}</h4>
        <p className={styles.note}>{s.languageNote}</p>
        <label className={styles.field}>
          <span>{s.language}</span>
          <select
            data-testid="idioma"
            value={language}
            disabled={busy}
            onChange={(event) => changeLanguage(event.target.value as Language)}
          >
            {LANGUAGES.map((lang) => (
              <option key={lang.id} value={lang.id}>
                {lang.name}
              </option>
            ))}
          </select>
        </label>
        {busy && <p className={styles.note}>{s.languageBusy}</p>}

        <h4 className={styles.section}>{s.editor}</h4>
        <p className={styles.note}>{s.editorNote}</p>
        {editors ? (
          editors.installed.length ? (
            <label className={styles.field}>
              <span>{s.openWith}</span>
              <select
                data-testid="ajustes-editor"
                value={
                  editors.chosen && editors.installed.includes(editors.chosen) ? editors.chosen : ''
                }
                onChange={(event) => event.target.value && onChooseEditor(event.target.value)}
              >
                <option value="" disabled>
                  {s.askFirstTime}
                </option>
                {editors.installed.map((app) => (
                  <option key={app} value={app}>
                    {app}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className={styles.note}>{s.noEditors}</p>
          )
        ) : (
          <p className={styles.note}>{s.onlyDesktop}</p>
        )}

        <h4 className={styles.section}>{s.clis}</h4>
        <p className={styles.note}>{s.clisNote}</p>
        {clis ? (
          <>
            <table className={styles.table} data-testid="versiones-cli">
              <tbody>
                {(['codex', 'claude'] as const).map((id) => {
                  const found = updates.versions?.[id];
                  const installed = clis[id].version;
                  const newer = found && isNewer(found.latest, installed) ? found.latest : null;
                  return (
                    <tr key={id} data-testid={`cli-${id}`}>
                      <td>{CLI_NAMES[id]}</td>
                      <td>{installed ?? s.notInstalled}</td>
                      <td>{clis[id].model ?? s.defaultModel}</td>
                      <td>
                        {updates.versions === null ? (
                          <span className={styles.muted}>{s.checking}</span>
                        ) : newer && installed ? (
                          found?.how ? (
                            <button
                              type="button"
                              className={styles.update}
                              disabled={busy || updates.updating !== null}
                              title={busy ? s.updateBusy : s.updateHow(found.how)}
                              onClick={() => void updates.update(id)}
                            >
                              {updates.updating === id ? s.updating : s.update(newer)}
                            </button>
                          ) : (
                            <span className={styles.muted} title={s.updateManual}>
                              {s.latest(newer)}
                            </span>
                          )
                        ) : (
                          installed &&
                          found?.latest && <span className={styles.muted}>{s.upToDate}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {(['codex', 'claude'] as const).map((id) => {
              const result = updates.results[id];
              if (!result) return null;
              return (
                <p key={id} className={styles.note} role="status" data-testid={`actualizado-${id}`}>
                  {result.ok && result.version
                    ? s.updated(result.version)
                    : `${s.updateFailed} ${result.output.split('\n').slice(-3).join(' ')}`}
                </p>
              );
            })}
          </>
        ) : (
          <p className={styles.note}>{s.onlyDesktop}</p>
        )}

        <h4 className={styles.section}>{s.awake}</h4>
        <p className={styles.note}>{s.awakeNote}</p>
        {awake ? (
          <label className={styles.check}>
            <input
              type="checkbox"
              data-testid="despierto"
              checked={awake.enabled}
              onChange={(event) => void setAwake(event.target.checked)}
            />
            <span>{s.awakeToggle}</span>
          </label>
        ) : (
          <p className={styles.note}>{s.onlyDesktop}</p>
        )}
      </div>
    </section>
  );
}

function noop() {}
