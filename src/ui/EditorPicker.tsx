import { useEffect, useRef, useState } from 'react';
import styles from './EditorPicker.module.css';
import { t } from '../i18n';

interface Props {
  /** Los editores de código que hay en tu ordenador. */
  editors: string[];
  /** El archivo que quieres abrir, para que sepas de qué va. */
  path: string;
  /** El editor elegido, o null si cierras sin elegir. */
  onChoose: (app: string | null) => void;
}

/**
 * La primera vez que abres código «en tu editor», la app te pregunta con cuál
 * entre los que tienes instalados. Se queda guardado y se cambia en Ajustes
 * de la escuela.
 */
export function EditorPicker({ editors, path, onChoose }: Props) {
  const s = t.editorPicker;
  const dialog = useRef<HTMLDialogElement>(null);
  const [picked, setPicked] = useState(editors[0] ?? '');
  useEffect(() => {
    const node = dialog.current;
    if (node && !node.open) node.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="elegir-editor-titulo"
      data-testid="elegir-editor"
      onCancel={(event) => {
        event.preventDefault();
        onChoose(null);
      }}
    >
      <form
        method="dialog"
        className={styles.box}
        onSubmit={(event) => {
          event.preventDefault();
          onChoose(picked || null);
        }}
      >
        <p className={styles.kicker}>{s.kicker}</p>
        <h3 id="elegir-editor-titulo" className={styles.title}>
          {s.title}
        </h3>
        <p className={styles.note}>{s.note}</p>
        <div className={styles.list} role="radiogroup" aria-label={s.listLabel}>
          {editors.map((app) => (
            <label key={app} className={app === picked ? `${styles.row} ${styles.on}` : styles.row}>
              <input
                type="radio"
                name="editor"
                value={app}
                checked={app === picked}
                onChange={() => setPicked(app)}
              />
              {app}
            </label>
          ))}
        </div>
        <p className={styles.file} title={path}>
          {s.willOpen} <code>{path}</code>
        </p>
        <div className={styles.actions}>
          <button type="button" onClick={() => onChoose(null)}>
            {s.notNow}
          </button>
          <button type="submit" className={styles.primary} disabled={!picked}>
            {s.openWith(picked)}
          </button>
        </div>
      </form>
    </dialog>
  );
}
