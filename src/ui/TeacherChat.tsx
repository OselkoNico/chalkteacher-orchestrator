import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ChatMessage } from '../useClassroom';
import styles from './TeacherChat.module.css';

const timeFormat = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' });

const SUGGESTIONS = ['¿Cómo va?', '¿Qué archivos tocan?', 'Activa T4'];

interface Props {
  chat: ChatMessage[];
  onSend: (text: string) => void;
}

/**
 * Columna central: chat directo con el Profesor Búho. Solo hay conversación;
 * las revisiones y los avisos viven en la pizarra y en el panel del proyecto.
 */
export function TeacherChat({ chat, onSend }: Props) {
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLOListElement>(null);

  // Baja al último mensaje cada vez que llega uno.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [chat.length]);

  function submit(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (text === '') return;
    onSend(text);
    setDraft('');
  }

  return (
    <section className={styles.chat} aria-label="Chat con el profesor">
      <ol
        ref={listRef}
        className={styles.messages}
        role="log"
        aria-live="polite"
        data-testid="chat"
      >
        {chat.map((message) => (
          <li
            key={message.id}
            className={message.from === 'tu' ? styles.mine : styles.teacher}
            data-from={message.from}
          >
            {message.from === 'profesor' && (
              <span className={styles.avatar} aria-hidden="true">
                🦉
              </span>
            )}
            <div className={styles.bubble}>
              <p className={styles.text}>{message.text}</p>
              <time className={styles.time}>{timeFormat.format(message.at)}</time>
            </div>
          </li>
        ))}
      </ol>

      <div className={styles.suggestions}>
        {SUGGESTIONS.map((text) => (
          <button key={text} type="button" onClick={() => onSend(text)}>
            {text}
          </button>
        ))}
      </div>

      <form className={styles.composer} onSubmit={submit}>
        <input
          aria-label="Mensaje para el profesor"
          placeholder="Escribe al Profesor Búho… (p. ej. «nueva tarea: arreglar el login para Codex en login»)"
          value={draft}
          maxLength={500}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button type="submit">Enviar</button>
      </form>
    </section>
  );
}
