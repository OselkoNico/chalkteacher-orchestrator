import { useState } from 'react';
import {
  EFFORT_WORDS,
  LEVEL_WORDS,
  LEVELS,
  MODEL_HINTS,
  ModelNameSchema,
  withLevel,
  type LevelTable,
} from '../core/levels';
import type { CliStatus, RealProvider } from '../core/live';
import { EffortSchema, type Budget, type Effort, type Provider } from '../core/types';
import styles from './LevelSettings.module.css';
import { t } from '../i18n';

const s = t.levels;

interface Props {
  levels: LevelTable;
  onChange: (table: LevelTable) => void;
  providers: { id: RealProvider; provider: Provider | undefined }[];
  /** Para decir qué modelo es «el de tu CLI». */
  clis: CliStatus | null;
}

/**
 * La tabla de niveles: el profesor solo elige el nivel de cada tarea y aquí
 * decides qué modelo y qué esfuerzo usa cada IA en cada nivel.
 */
export function LevelSettings({ levels, onChange, providers, clis }: Props) {
  return (
    <div className={styles.grid} data-testid="niveles">
      {providers.map(({ id, provider }) => (
        <div key={id} className={styles.card} data-testid={`niveles-${id}`}>
          <strong>
            <i className={styles.dot} style={{ background: provider?.color }} />
            {provider?.name ?? id}
          </strong>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>{s.level}</th>
                <th>{s.model}</th>
                <th>{s.effort}</th>
              </tr>
            </thead>
            <tbody>
              {LEVELS.map((level) => (
                <LevelRow
                  key={`${level}-${levels[id][level].model ?? ''}`}
                  provider={id}
                  level={level}
                  levels={levels}
                  onChange={onChange}
                  cliModel={clis?.[id].model ?? null}
                />
              ))}
            </tbody>
          </table>
          <datalist id={`modelos-${id}`}>
            {[...new Set([...(clis?.[id].model ? [clis[id].model] : []), ...MODEL_HINTS[id]])].map(
              (model) => (
                <option key={model} value={model} />
              ),
            )}
          </datalist>
        </div>
      ))}
    </div>
  );
}

function LevelRow({
  provider,
  level,
  levels,
  onChange,
  cliModel,
}: {
  provider: RealProvider;
  level: Budget;
  levels: LevelTable;
  onChange: (table: LevelTable) => void;
  cliModel: string | null;
}) {
  const plan = levels[provider][level];
  const [draft, setDraft] = useState(plan.model ?? '');
  const [error, setError] = useState(false);

  /** Vacío: el modelo de tu CLI. Si no es un nombre válido, no se guarda. */
  const commit = () => {
    const text = draft.trim();
    if (!text) {
      setError(false);
      if (plan.model !== null) onChange(withLevel(levels, provider, level, { model: null }));
      return;
    }
    const parsed = ModelNameSchema.safeParse(text);
    setError(!parsed.success);
    if (parsed.success && parsed.data !== plan.model)
      onChange(withLevel(levels, provider, level, { model: parsed.data }));
  };

  return (
    <tr>
      <td>{LEVEL_WORDS[level]}</td>
      <td>
        <input
          className={error ? `${styles.model} ${styles.invalid}` : styles.model}
          aria-label={s.modelLabel(provider, level)}
          aria-invalid={error}
          data-testid={`nivel-${provider}-${level}-modelo`}
          list={`modelos-${provider}`}
          value={draft}
          placeholder={s.cliModel(cliModel)}
          spellCheck={false}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commit();
          }}
        />
        {error && <small className={styles.error}>{s.invalidModel}</small>}
      </td>
      <td>
        <select
          aria-label={s.effortLabel(provider, level)}
          data-testid={`nivel-${provider}-${level}-esfuerzo`}
          value={plan.effort}
          onChange={(event) =>
            onChange(
              withLevel(levels, provider, level, {
                effort: EffortSchema.parse(event.target.value),
              }),
            )
          }
        >
          {EffortSchema.options.map((effort: Effort) => (
            <option key={effort} value={effort}>
              {EFFORT_WORDS[effort]}
            </option>
          ))}
        </select>
      </td>
    </tr>
  );
}
