import { useEffect, useRef, useState } from 'react';
import styles from './EditorPicker.module.css';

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
        <p className={styles.kicker}>Primera vez</p>
        <h3 id="elegir-editor-titulo" className={styles.title}>
          ¿Con qué editor abro el código?
        </h3>
        <p className={styles.note}>
          Estos son los que tienes instalados. Lo recordaré para la próxima vez; puedes cambiarlo
          cuando quieras en Ajustes de la escuela.
        </p>
        <div className={styles.list} role="radiogroup" aria-label="Editores instalados">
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
          Abrirá <code>{path}</code>
        </p>
        <div className={styles.actions}>
          <button type="button" onClick={() => onChoose(null)}>
            Ahora no
          </button>
          <button type="submit" className={styles.primary} disabled={!picked}>
            Abrir con {picked || '…'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
