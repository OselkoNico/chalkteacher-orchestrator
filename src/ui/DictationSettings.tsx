import {
  DICTATION_LANGUAGES,
  WHISPER_MODELS,
  whisperReady,
  type DictationEngine,
  type WhisperModelId,
} from '../core/dictation';
import { useDictation } from '../useDictation';
import styles from './SchoolSettings.module.css';
import { t } from '../i18n';

const s = t.dictation;

/**
 * Ajustes › Dictado: qué dictado usa el botón del micro. Whisper local se
 * prepara aquí en dos pasos: instalar whisper.cpp (con Homebrew) y bajar el
 * modelo una vez. Mientras falte algo, el micro sigue con el dictado del Mac.
 */
export function DictationSettings() {
  const { status, save, download, cancel, remove, install } = useDictation();
  if (!status) return null;
  const { settings } = status;
  const ready = whisperReady(status);
  const chosen: DictationEngine | null = status.engine;
  const progress = status.downloading;
  const percent =
    progress?.totalBytes && progress.totalBytes > 0
      ? Math.min(100, Math.round((progress.receivedBytes / progress.totalBytes) * 100))
      : null;

  return (
    <>
      <h4 className={styles.section}>{s.title}</h4>
      <p className={styles.note}>{s.note}</p>

      <div className={styles.dictation} data-testid="ajustes-dictado">
        <label className={styles.choice}>
          <input
            type="radio"
            name="dictado"
            checked={chosen === 'whisper'}
            disabled={!ready}
            onChange={() => void save({ ...settings, engine: 'whisper' })}
          />
          <span>
            <strong>{s.whisper}</strong>
            <small>{ready ? s.whisperNote : s.whisperNotReady(status.macAvailable)}</small>
          </span>
        </label>
        {status.macAvailable && (
          <label className={styles.choice}>
            <input
              type="radio"
              name="dictado"
              checked={chosen === 'mac'}
              onChange={() => void save({ ...settings, engine: 'mac' })}
            />
            <span>
              <strong>{s.mac}</strong>
              <small>{s.macNote}</small>
            </span>
          </label>
        )}

        <ol className={styles.steps}>
          <li data-done={status.whisperCli !== null}>
            <span>
              {s.stepCli}{' '}
              {status.whisperCli ? (
                <small className={styles.ok}>{s.found(status.whisperCli)}</small>
              ) : status.installing ? (
                <small>{s.installing}</small>
              ) : status.brewAvailable ? (
                <button type="button" onClick={() => void install()}>
                  {s.install}
                </button>
              ) : (
                <small>{status.macAvailable ? s.installManual : s.installManualLinux}</small>
              )}
            </span>
          </li>
          <li data-done={status.downloaded.includes(settings.model)}>
            <span>{s.stepModel}</span>
            <div className={styles.models}>
              {WHISPER_MODELS.map((model) => {
                const have = status.downloaded.includes(model.id);
                const busy = progress?.model === model.id;
                return (
                  <div
                    key={model.id}
                    className={styles.model}
                    data-chosen={settings.model === model.id}
                  >
                    <label>
                      <input
                        type="radio"
                        name="modelo-whisper"
                        checked={settings.model === model.id}
                        onChange={() =>
                          void save({ ...settings, model: model.id as WhisperModelId })
                        }
                      />
                      <strong>{model.id}</strong>
                      <small>
                        {model.sizeMiB} MiB · {s.modelHint[model.id]}
                      </small>
                    </label>
                    {have ? (
                      <button type="button" onClick={() => void remove(model.id)}>
                        {s.removeModel}
                      </button>
                    ) : busy ? (
                      <span className={styles.progress}>
                        <progress max={100} value={percent ?? undefined} />
                        <small>{percent === null ? s.downloading : `${percent} %`}</small>
                        <button type="button" onClick={cancel}>
                          {s.cancel}
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={progress !== null}
                        onClick={() => void download(model.id)}
                      >
                        {s.download}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </li>
        </ol>

        <label className={styles.inline}>
          {s.language}
          <select
            value={settings.language}
            onChange={(e) => {
              const language = DICTATION_LANGUAGES.find((id) => id === e.target.value);
              if (language) void save({ ...settings, language });
            }}
          >
            {DICTATION_LANGUAGES.map((id) => (
              <option key={id} value={id}>
                {s.languages[id]}
              </option>
            ))}
          </select>
        </label>
        {status.error && (
          <p className={styles.note} role="alert">
            {s.failed(status.error)}
          </p>
        )}
      </div>
    </>
  );
}
