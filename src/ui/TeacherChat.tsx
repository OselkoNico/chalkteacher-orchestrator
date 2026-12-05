import { useEffect, useRef, useState } from 'react';
import type { TaskDraft } from '../core/teacherBot';
import type { ChatMessage } from '../useClassroom';
import styles from './TeacherChat.module.css';

const timeFormat = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' });

const SUGGESTIONS = ['Nueva tarea', '¿Cómo va?', '¿Qué archivos tocan?'];

const DRAFT_STEPS: Record<TaskDraft['step'], string> = {
  titulo: 'título',
  descripcion: 'qué hay que hacer',
  terminado: 'cuándo está terminada',
  reparto: 'quién y dónde',
};

interface Props {
  chat: ChatMessage[];
  draft: TaskDraft | null;
  onSend: (text: string) => void;
}

/**
 * Chat con el Profesor Búho. Solo hay conversación; las revisiones y los
 * avisos viven en la pizarra y en el panel del proyecto.
 */
export function TeacherChat({ chat, draft, onSend }: Props) {
  const [text, setText] = useState('');
  const listRef = useRef<HTMLOListElement>(null);

  // Baja al último mensaje cada vez que llega uno.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [chat.length]);

  function submit(event: { preventDefault: () => void }) {
    event.preventDefault();
    if (text.trim() === '') return;
    onSend(text);
    setText('');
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

      <div className={styles.dock}>
        {draft ? (
          <div className={styles.draft} data-testid="borrador-tarea">
            <span>
              Preparando tarea{draft.title ? ` «${draft.title}»` : ''} · falta:{' '}
              {DRAFT_STEPS[draft.step]}
            </span>
            <button type="button" onClick={() => onSend('cancela')}>
              Cancelar
            </button>
          </div>
        ) : (
          <div className={styles.suggestions}>
            {SUGGESTIONS.map((suggestion) => (
              <button key={suggestion} type="button" onClick={() => onSend(suggestion)}>
                {suggestion}
              </button>
            ))}
          </div>
        )}

        <form className={styles.composer} onSubmit={submit}>
          <textarea
            aria-label="Mensaje para el profesor"
            placeholder="Escribe al Profesor Búho… («nueva tarea» para preparar una)"
            value={text}
            rows={2}
            maxLength={2000}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              // Intro envía; Mayúsculas + Intro hace un salto de línea.
              if (e.key === 'Enter' && !e.shiftKey) submit(e);
            }}
          />
          <button type="submit" className={styles.send}>
            Enviar
          </button>
        </form>
      </div>
    </section>
  );
}
