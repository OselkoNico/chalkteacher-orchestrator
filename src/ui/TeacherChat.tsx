import { useEffect, useRef } from 'react';
import { Composer } from './Composer';
import { Owl } from './Owl';
import type { TaskDraft } from '../core/teacherBot';
import type { ChatMessage } from '../useClassroom';
import styles from './TeacherChat.module.css';

const timeFormat = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' });

const SUGGESTIONS = ['Nueva tarea', '¿Cómo va?', '¿Qué archivos tocan?', 'Ayuda'];

const DRAFT_STEPS: Record<TaskDraft['step'], string> = {
  titulo: 'título',
  descripcion: 'qué hay que hacer',
  terminado: 'cuándo está terminada',
  reparto: 'quién y dónde',
  archivos: 'qué archivos puede tocar',
  limites: 'límites',
  presupuesto: 'presupuesto',
  confirmar: 'tu confirmación',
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
  const listRef = useRef<HTMLOListElement>(null);

  // Baja al último mensaje cada vez que llega uno.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [chat.length]);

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
              <span className={styles.avatar}>
                <Owl size={20} />
              </span>
            )}
            <div className={styles.bubble}>
              {message.from === 'profesor' && (
                <span className={styles.who}>
                  Profesor Búho · <time>{timeFormat.format(message.at)}</time>
                </span>
              )}
              <p className={styles.text}>{message.text}</p>
            </div>
          </li>
        ))}
      </ol>

      <Composer
        label="Mensaje para el profesor"
        placeholder="Escribe al Profesor Búho… («nueva tarea» para preparar una)"
        onSend={onSend}
      >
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
      </Composer>
    </section>
  );
}
