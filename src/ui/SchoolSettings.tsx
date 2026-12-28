import { desktopEventOn, desktopEvents, quietSettings } from '../core/quiet';
import { setPref, prefStore } from '../prefs';
import { useEffect, useState, type CSSProperties } from 'react';
import { Shortcuts } from './Shortcuts';
import { UsagePanel, Appearance } from './Preferences';
import { currentWindow, formatUsd, usageTotals } from '../core/limits';
import {
  formatTokens,
  REAL_PROVIDERS,
  SIGN_IN_COMMAND,
  SANDBOX_GUIDE,
  SANDBOX_INSTALL,
  sandboxProblem,
  signedOutClis,
  type CliStatus,
} from '../core/live';
import type { ClassroomState } from '../core/types';
import type { LimitsView } from '../useLimits';
import { ago, LIMIT_SOURCES, LimitLine } from './Limits';
import { LevelSettings } from './LevelSettings';
import { PrincipalName } from './PrincipalName';
import { DictationSettings } from './DictationSettings';
import { About } from './About';
import type { LevelTable } from '../core/levels';
import type { TeacherModels } from '../core/teacherBrain';
import styles from './SchoolSettings.module.css';
import { useCliUpdates, useSandboxSetup } from '../useSystem';
import { isNewer } from '../core/system';
import type { RealProvider } from '../core/live';
import { changeLanguage, language, LANGUAGES, t, type Language } from '../i18n';

const s = t.schoolSettings;

interface Props {
  rooms: import('../core/classrooms').ClassroomInfo[];
  repo: string;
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
  /** Vuelve a mirar los CLI: al abrir los ajustes y tras actualizar uno. */
  onRefreshClis?: () => void;
  /** Todos los modelos de cada IA, para elegirlos en la tabla de niveles. */
  models: TeacherModels;
}

const CLI_NAMES: Record<RealProvider, string> = { codex: 'Codex CLI', claude: 'Claude Code' };

/**
 * Los ajustes de la escuela, que valen para todos los proyectos. De momento:
 * tus límites de cada IA con todo detalle, cuánto han gastado los alumnos
 * reales de esta aula (tokens de la tarea, caché y coste) y con qué editor
 * se abre el código.
 */
export function SchoolSettings({
  rooms,
  repo,
  state,
  limits,
  clis,
  editors,
  onChooseEditor,
  levels,
  onChangeLevels,
  onRefreshClis = noop,
  models,
}: Props) {
  const [quiet, setQuiet] = useState(() => quietSettings(prefStore));
  const [active, highlight] = useState(0);
  const updates = useCliUpdates(onRefreshClis);
  const sandboxSetup = useSandboxSetup(onRefreshClis);
  // Quizá acabas de iniciar sesión en la terminal de la app, sin salir de la ventana.
  useEffect(() => onRefreshClis(), [onRefreshClis]);
  const providers = REAL_PROVIDERS.map((id) => ({
    id,
    provider: state.providers.find((p) => p.id === id),
  })).filter((row) => row.provider);

  // Cambiar de idioma recarga la ventana: mejor no hacerlo con alumnos trabajando.
  const problem = sandboxProblem(clis);
  const busy = state.tasks.some((task) => task.status === 'en_marcha');

  return (
    <section className={styles.page} aria-label={s.label} data-testid="ajustes-escuela">
      <div className={styles.layout}>
        <nav className={styles.menu} aria-label={s.label}>
          {[
            [0, t.generalSettings],
            [3, s.language],
            [6, t.appearance],
            [7, t.notifications],
            [1, s.limits],
            [2, s.levels],
            [8, t.dictationNav],
            [5, t.keys],
            [4, s.editor],
            [9, s.clis],
            [10, s.about],
          ].map(([i, x]) => (
            <button
              type="button"
              key={x}
              id={`ajuste-${i}`}
              aria-current={active === i ? 'location' : undefined}
              onClick={() => {
                const target = document.getElementById('setting' + i);
                highlight(Number(i));
                target?.scrollIntoView({ block: 'start' });
                target?.focus({ preventScroll: true });
              }}
            >
              {x}
            </button>
          ))}
        </nav>
        <div className={styles.box}>
          <div tabIndex={-1} id="setting0">
            <PrincipalName />
          </div>

          <h4 tabIndex={-1} id="setting3" className={styles.section}>
            {s.language}
          </h4>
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

          <div tabIndex={-1} id="setting6">
            <Appearance repo={repo} />
          </div>
          <fieldset className="tools" tabIndex={-1} id="setting7">
            <legend>{t.notifications}</legend>
            <p className={styles.note}>{t.noticeHelp}</p>
            {desktopEvents.map((x, i) => (
              <label key={x}>
                <input
                  type="checkbox"
                  defaultChecked={desktopEventOn(prefStore, x)}
                  onChange={(e) => {
                    setPref('quiet:enabled', quiet.enabled ? '1' : '0');
                    setPref('notify:' + x, e.target.checked ? '1' : '0');
                  }}
                />
                {t.noticeNames[i]}{' '}
              </label>
            ))}
            <p>
              <label>
                <input
                  type="checkbox"
                  checked={quiet.enabled}
                  onChange={(e) => {
                    setPref('quiet:enabled', e.target.checked ? '1' : '0');
                    setQuiet({ ...quiet, enabled: e.target.checked });
                  }}
                />
                {t.quiet}
              </label>
            </p>
            {quiet.enabled && (
              <>
                <p>
                  {(['start', 'end'] as const).map((field, i) => (
                    <label key={field}>
                      {i ? t.quietEnd : t.quietStart}
                      <select
                        value={quiet[field]}
                        onChange={(e) => {
                          setPref('quiet:' + i, e.target.value);
                          setQuiet({ ...quiet, [field]: Number(e.target.value) });
                        }}
                      >
                        {Array.from({ length: 24 }, (_, hour) => (
                          <option value={hour} key={hour}>
                            {String(hour).padStart(2, '0')}:00
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                  {quiet.end < quiet.start && t.quietNext}
                </p>
                <p className={styles.note}>{t.quietInfo}</p>
              </>
            )}
          </fieldset>
          <h4 tabIndex={-1} id="setting1" className={styles.section}>
            {s.limits}
          </h4>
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
                      {found
                        ? t.limits.dataFrom(ago(found.seenAt, limits.now))
                        : t.limits.noDataYet}
                      {LIMIT_SOURCES[id]}
                    </small>
                  </div>
                );
              })}
            </div>
          )}

          <h4 className={styles.section}>{s.usage}</h4>
          <p className={styles.note}>{s.usageNote}</p>
          <UsagePanel rooms={rooms} state={state} repo={repo} now={limits.now} />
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
                      <i
                        className={`${styles.dot} ia`}
                        style={{ '--ia': provider.color } as CSSProperties}
                      />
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

          <h4 tabIndex={-1} id="setting2" className={styles.section}>
            {s.levels}
          </h4>
          <p className={styles.note}>{s.levelsNote}</p>
          <LevelSettings
            levels={levels}
            onChange={onChangeLevels}
            providers={providers}
            clis={clis}
            models={models}
          />

          <div tabIndex={-1} id="setting8">
            <DictationSettings />
          </div>
          <h4 tabIndex={-1} id="setting5" className={styles.section}>
            {t.keys}
          </h4>
          <Shortcuts />
          <h4 tabIndex={-1} id="setting4" className={styles.section}>
            {s.editor}
          </h4>
          <p className={styles.note}>{s.editorNote}</p>
          {editors ? (
            editors.installed.length ? (
              <label className={styles.field}>
                <span>{s.openWith}</span>
                <select
                  data-testid="ajustes-editor"
                  value={
                    editors.chosen && editors.installed.includes(editors.chosen)
                      ? editors.chosen
                      : ''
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

          <h4 tabIndex={-1} id="setting9" className={styles.section}>
            {s.clis}
          </h4>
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
                        <td className={clis[id].signedIn === false ? styles.warn : undefined}>
                          {installed && sessionLabel(clis[id].signedIn)}
                        </td>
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
              {signedOutClis(clis).map((id) => (
                <p key={id} className={styles.note} data-testid={`iniciar-sesion-${id}`}>
                  {s.signInWith(CLI_NAMES[id])} <code>{SIGN_IN_COMMAND[id]}</code>. {s.signInAfter}
                </p>
              ))}
              {problem && (
                <p className={styles.note} data-testid="sandbox-claude">
                  {s.sandbox[problem]}
                  {problem === 'windows-setup' && (
                    <>
                      {' '}
                      <button
                        type="button"
                        className={styles.update}
                        disabled={sandboxSetup.working}
                        onClick={() => void sandboxSetup.start()}
                        data-testid="preparar-sandbox"
                      >
                        {sandboxSetup.working ? s.settingUp : s.setupSandbox}
                      </button>
                      {sandboxSetup.error !== null && (
                        <span role="alert">
                          {' '}
                          {s.setupFailed} {sandboxSetup.error}
                        </span>
                      )}
                    </>
                  )}
                  {(problem === 'missing' || problem === 'blocked') && (
                    <>
                      {' '}
                      <code>{problem === 'missing' ? SANDBOX_INSTALL : SANDBOX_GUIDE}</code>.{' '}
                      {s.sandboxAfter}
                    </>
                  )}
                </p>
              )}
              {(['codex', 'claude'] as const).map((id) => {
                const result = updates.results[id];
                if (!result) return null;
                return (
                  <p
                    key={id}
                    className={styles.note}
                    role="status"
                    data-testid={`actualizado-${id}`}
                  >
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

          <h4 tabIndex={-1} id="setting10" className={styles.section}>
            {s.about}
          </h4>
          <About />
        </div>
      </div>
    </section>
  );
}

function sessionLabel(signedIn: boolean | null): string {
  if (signedIn === null) return s.signedUnknown;
  return signedIn ? s.signedIn : s.signedOut;
}

function noop() {}
