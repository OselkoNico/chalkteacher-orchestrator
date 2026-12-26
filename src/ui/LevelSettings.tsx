import { useState, type CSSProperties } from 'react';
import {
  EFFORT_WORDS,
  LEVEL_WORDS,
  LEVELS,
  ModelNameSchema,
  withLevel,
  type LevelTable,
} from '../core/levels';
import type { CliStatus, RealProvider } from '../core/live';
import { modelLabel, type ModelOption, type TeacherModels } from '../core/teacherBrain';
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
  /** Todos los modelos que ofrece cada CLI (los mismos que el selector del profesor). */
  models: TeacherModels;
}

/** El valor del desplegable que abre la casilla para escribir otro nombre. */
const OTHER = '__otro__';

/**
 * La tabla de niveles: el profesor solo elige el nivel de cada tarea y aquí
 * decides qué modelo y qué esfuerzo usa cada IA en cada nivel.
 */
export function LevelSettings({ levels, onChange, providers, clis, models }: Props) {
  return (
    <div className={styles.grid} data-testid="niveles">
      {providers.map(({ id, provider }) => (
        <div key={id} className={styles.card} data-testid={`niveles-${id}`}>
          <strong>
            <i
              className={`${styles.dot} ia`}
              style={{ '--ia': provider?.color } as CSSProperties}
            />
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
                  key={`${level}-${levels[id][level].model ?? ''}-${models[id].length}`}
                  provider={id}
                  level={level}
                  levels={levels}
                  onChange={onChange}
                  cliModel={clis?.[id].model ?? null}
                  options={models[id]}
                />
              ))}
            </tbody>
          </table>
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
  options,
}: {
  provider: RealProvider;
  level: Budget;
  levels: LevelTable;
  onChange: (table: LevelTable) => void;
  cliModel: string | null;
  options: ModelOption[];
}) {
  const plan = levels[provider][level];
  const known = plan.model === null || options.some((option) => option.value === plan.model);
  /** Escribiendo un nombre que no está en la lista (o uno guardado que ya no sale en ella). */
  const [typing, setTyping] = useState(!known);
  const [draft, setDraft] = useState(plan.model ?? '');
  const [error, setError] = useState(false);

  const choose = (value: string) => {
    if (value === OTHER) {
      setDraft(plan.model ?? '');
      setTyping(true);
      return;
    }
    const model = value === '' ? null : value;
    if (model !== plan.model) onChange(withLevel(levels, provider, level, { model }));
  };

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
        {typing ? (
          <div className={styles.typing}>
            <input
              className={error ? `${styles.model} ${styles.invalid}` : styles.model}
              aria-label={s.modelLabel(provider, level)}
              aria-invalid={error}
              data-testid={`nivel-${provider}-${level}-modelo`}
              value={draft}
              placeholder={s.cliModel(cliModel)}
              spellCheck={false}
              autoFocus={known}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={commit}
              onKeyDown={(event) => {
                if (event.key === 'Enter') commit();
              }}
            />
            {options.length > 0 && (
              <button
                type="button"
                className={styles.back}
                data-testid={`nivel-${provider}-${level}-lista`}
                onClick={() => {
                  setError(false);
                  setTyping(false);
                  if (plan.model !== null && !options.some((o) => o.value === plan.model))
                    onChange(withLevel(levels, provider, level, { model: null }));
                }}
              >
                {s.backToList}
              </button>
            )}
          </div>
        ) : (
          <select
            className={styles.model}
            aria-label={s.modelLabel(provider, level)}
            data-testid={`nivel-${provider}-${level}-modelo`}
            value={plan.model ?? ''}
            onChange={(event) => choose(event.target.value)}
          >
            <option value="">{s.cliModel(cliModel)}</option>
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {modelLabel(option)}
                {option.label !== option.value ? ` · ${option.value}` : ''}
              </option>
            ))}
            <option value={OTHER}>{s.otherModel}</option>
          </select>
        )}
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
