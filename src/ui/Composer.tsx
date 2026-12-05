import { useState, type ReactNode } from 'react';
import styles from './Composer.module.css';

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
        <button type="submit" className={styles.send}>
          Enviar
        </button>
      </form>
    </div>
  );
}
