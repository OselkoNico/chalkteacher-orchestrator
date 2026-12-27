import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { hasChanges, type FileReadResult } from '../core/files';
import type { RealAgents } from '../useRealAgents';
import styles from './FileView.module.css';
import { t } from '../i18n';
import { shortcut } from './platform';

const s = t.fileView;

/** El editor se descarga la primera vez que abres un archivo: la app arranca igual de rápido. */
const CodeEditor = lazy(() => import('./CodeEditor').then((m) => ({ default: m.CodeEditor })));

/** El archivo abierto en la columna central y de dónde sale. */
export interface OpenedFile {
  path: string;
  /** null: tu copia de trabajo. Si no, la carpeta de esa tarea real. */
  taskId: string | null;
  /** La rama de esa tarea: si ya se aprobó, sus cambios se leen de ahí. */
  branch?: string | null;
  /** Quién lo cambió, para decirlo en la cabecera («Mapache · T3»). */
  owner: string | null;
  /** Identificador de la pestaña mientras permanezca abierta. */
  at: number;
}

type Mode = 'editar' | 'cambios';

interface Props {
  onDirty: (at: number, dirty: boolean) => void;
  onAttach: (text: string) => void;
  active?: boolean;
  file: OpenedFile;
  real: Pick<RealAgents, 'readFile' | 'writeFile' | 'openFile'>;
  split: boolean;
  onToggleSplit: () => void;
  onClose: () => void;
}

/**
 * Un archivo del proyecto en la columna central: se edita allí mismo y, si
 * tiene cambios respecto al último commit, se ven en el mismo editor. Con un
 * alumno trabajando todavía en él, solo se puede mirar.
 */
export function FileView({
  onDirty,
  onAttach,
  active = true,
  file,
  real,
  split,
  onToggleSplit,
  onClose,
}: Props) {
  /** Lo leído, con el archivo al que pertenece: si no es el de ahora, aún se está abriendo. */
  const [read, setRead] = useState<{ key: string; result: FileReadResult } | null>(null);
  const key = `${file.taskId ?? ''}:${file.path}:${file.at}`;
  const loaded = read?.key === key ? read.result : null;
  const setLoaded = (result: FileReadResult) => setRead({ key, result });
  const [selection, select] = useState('');
  const [draft, setDraft] = useState('');
  const [mode, setMode] = useState<Mode>('editar');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  const [closing, setClosing] = useState(false);
  /** Sube al recargar, para volver a crear el editor con lo que hay en disco. */
  const [generation, setGeneration] = useState(0);
  const { readFile, writeFile, openFile } = real;

  /** Pone en el editor lo leído del disco, empezando de cero. */
  const show = useCallback((key: string, result: FileReadResult) => {
    setRead({ key, result });
    setNotice(null);
    setClosing(false);
    setGeneration((g) => g + 1);
    if (result.kind === 'texto') {
      setDraft(result.content);
      setMode(hasChanges(result) ? 'cambios' : 'editar');
    }
  }, []);

  useEffect(() => {
    let live = true;
    void readFile({ path: file.path, taskId: file.taskId, branch: file.branch ?? null }).then(
      (result) => live && show(key, result),
    );
    return () => {
      live = false;
    };
  }, [readFile, show, key, file.path, file.taskId, file.branch]);

  const reload = () =>
    void readFile({ path: file.path, taskId: file.taskId, branch: file.branch ?? null }).then(
      (result) => show(key, result),
    );

  const text = loaded?.kind === 'texto' ? loaded : null;
  /** El archivo no existe: no hay nada que abrir en tu editor. */
  const missing = loaded?.kind === 'no_editable' && loaded.missing === true;
  const dirty = text !== null && draft !== text.content;
  useEffect(() => onDirty(file.at, dirty), [file.at, dirty, onDirty]);
  const changed = text !== null && (text.original === null || text.original !== draft);
  const readOnly = text?.readOnly ?? null;

  async function save(): Promise<boolean> {
    if (!text || !dirty || readOnly || saving) return false;
    setSaving(true);
    const result = await writeFile({
      path: file.path,
      taskId: file.taskId,
      content: draft,
      version: text.version,
    });
    setSaving(false);
    if (!result.ok) {
      setNotice({ error: true, text: result.error });
      return false;
    }
    setLoaded({ ...text, content: draft, version: result.version });
    setNotice({ error: false, text: s.saved });
    return true;
  }

  function close() {
    if (dirty && !closing) setClosing(true);
    else onClose();
  }

  const where = file.taskId ? s.taskFolder(file.taskId, file.owner ?? null) : s.workingCopy;

  return (
    <section
      className={styles.view}
      aria-label={s.label(file.path)}
      data-dirty={dirty}
      data-testid={active ? 'vista-archivo' : undefined}
    >
      <header className={styles.head}>
        <div className={styles.title}>
          <h2 className={styles.path} title={file.path}>
            <span className={styles.dir}>{dirname(file.path)}</span>
            {basename(file.path)}
          </h2>
          <span className={styles.meta}>
            {where}
            {file.branch && ' · ' + file.branch}
            {text && changed && (
              <span className={styles.tag}>{text.original === null ? s.isNew : s.changed}</span>
            )}
            {dirty && <span className={styles.unsaved}>{s.unsaved}</span>}
            {readOnly && <span className={styles.tag}>{s.readOnly}</span>}
          </span>
        </div>

        <div className={styles.tools}>
          {text && (
            <button
              title={t.attach}
              aria-label={t.attach}
              onClick={() => {
                const content = selection || draft;
                if (content.length > 1500) {
                  setNotice({ error: true, text: t.attachmentLimit });
                  return;
                }
                onAttach([file.owner ?? t.localCopy, file.path].join(' · ') + '\n' + content);
              }}
            >
              ＋
            </button>
          )}
          {text && text.original !== null && changed && (
            <div className={styles.modes} role="group" aria-label={s.modesLabel}>
              <button
                type="button"
                aria-pressed={mode === 'editar'}
                onClick={() => setMode('editar')}
              >
                {s.edit}
              </button>
              <button
                type="button"
                aria-pressed={mode === 'cambios'}
                onClick={() => setMode('cambios')}
                title={s.changesHint}
              >
                {s.changes}
              </button>
            </div>
          )}
          {text && !readOnly && (
            <button
              type="button"
              className={styles.primary}
              disabled={!dirty || saving}
              onClick={() => void save()}
              title={`${s.saveHint} (${shortcut('s')})`}
            >
              {saving ? s.saving : s.save}
            </button>
          )}
          {file.taskId === null && !missing && (
            <button
              type="button"
              className={styles.icon}
              onClick={() => openFile(file.path)}
              aria-label={s.openInEditor}
              title={s.openInEditorHint}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
              </svg>
            </button>
          )}
          <button
            type="button"
            className={styles.icon}
            aria-pressed={split}
            onClick={onToggleSplit}
            aria-label={split ? s.onlyFile : s.split}
            title={split ? s.onlyFile : s.splitHint}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <path d="M12 4v16" />
            </svg>
          </button>
          <button
            type="button"
            className={styles.icon}
            onClick={close}
            aria-label={s.close}
            title={s.close}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
      </header>

      {closing && (
        <div className={styles.bar} role="alert" data-testid="cerrar-sin-guardar">
          <span>{s.unsavedChanges(basename(file.path))}</span>
          <button
            type="button"
            className={styles.primary}
            onClick={() => void save().then((ok) => ok && onClose())}
          >
            {s.saveAndClose}
          </button>
          <button type="button" onClick={onClose}>
            {s.discard}
          </button>
          <button type="button" onClick={() => setClosing(false)}>
            {s.keepEditing}
          </button>
        </div>
      )}
      {readOnly && <p className={styles.bar}>{readOnly}</p>}
      {notice && (
        <p
          className={notice.error ? `${styles.bar} ${styles.error}` : styles.bar}
          role="status"
          data-testid="aviso-archivo"
        >
          {notice.text}
          {notice.error && (
            <button type="button" onClick={reload}>
              {s.reload}
            </button>
          )}
        </p>
      )}

      <div className={styles.body}>
        {loaded === null ? (
          <p className={styles.empty}>{s.opening}</p>
        ) : loaded.kind === 'no_editable' ? (
          <div className={styles.empty}>
            <p>{loaded.reason}</p>
            {file.taskId === null && !missing && (
              <button type="button" onClick={() => openFile(file.path)}>
                {s.openInYourEditor}
              </button>
            )}
          </div>
        ) : (
          <Suspense fallback={<p className={styles.empty}>{s.opening}</p>}>
            <CodeEditor
              onSelection={select}
              key={`${key}:${generation}`}
              path={file.path}
              content={loaded.content}
              original={mode === 'cambios' ? (loaded.original ?? '') : null}
              readOnly={readOnly !== null}
              onChange={(next) => {
                setDraft(next);
                setNotice(null);
              }}
              onSave={() => void save()}
            />
          </Suspense>
        )}
      </div>
    </section>
  );
}

function basename(path: string): string {
  return path.split('/').at(-1) ?? path;
}

function dirname(path: string): string {
  const parts = path.split('/');
  return parts.length > 1 ? `${parts.slice(0, -1).join('/')}/` : '';
}
