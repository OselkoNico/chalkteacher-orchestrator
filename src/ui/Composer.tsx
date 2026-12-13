import { useState, type ReactNode } from 'react';
import styles from './Composer.module.css';
import { t } from '../i18n';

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
