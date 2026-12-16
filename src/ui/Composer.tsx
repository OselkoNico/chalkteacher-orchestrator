import { useRef, useState, type ReactNode } from 'react';
import styles from './Composer.module.css';
import { t } from '../i18n';
import { desktopBridge } from '../desktop';

/** El dictado es el de macOS: el botón solo sale en la app de escritorio del Mac. */
function canDictate(): boolean {
  return desktopBridge() !== undefined && /Mac/.test(navigator.userAgent);
}

interface Props {
  label: string;
  placeholder: string;
  onSend: (text: string) => void;
  /** Lo que va encima de la caja: sugerencias o la tarea a medio preparar. */
  children?: ReactNode;
}

/** La caja para escribir a un agente. Intro envía; Mayúsculas + Intro, salto de línea. */
export function Composer({ label, placeholder, onSend, children }: Props) {
  const [text, setText] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  const [dictation] = useState(canDictate);

  /** El dictado escribe donde está el foco: primero la caja, luego que empiece. */
  function dictate() {
    box.current?.focus();
    void desktopBridge()
      ?.startDictation()
      .catch(() => false);
  }

  function submit(event: { preventDefault: () => void }) {
    event.preventDefault();
    if (text.trim() === '') return;
    onSend(text);
    setText('');
  }

  return (
    <div className={styles.dock}>
      {children}
      <form className={styles.composer} onSubmit={submit}>
        <textarea
          ref={box}
          aria-label={label}
          placeholder={placeholder}
          value={text}
          rows={2}
          maxLength={2000}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) submit(e);
          }}
        />
        <div className={styles.tools}>
          <span className={styles.hint}>{t.composer.hint}</span>
          {dictation && (
            <button
              type="button"
              className={styles.mic}
              aria-label={t.composer.dictate}
              title={t.composer.dictateHint}
              onClick={dictate}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="9" y="3" width="6" height="11" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
              </svg>
            </button>
          )}
          <button
            type="submit"
            className={styles.send}
            aria-label={t.composer.send}
            title={t.composer.send}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M12 19V5M5 12l7-7 7 7" />
            </svg>
          </button>
        </div>
      </form>
    </div>
  );
}
