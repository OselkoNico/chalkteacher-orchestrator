import { useEffect, useState } from 'react';
import type { ChatSession, SessionSummary } from '../core/history';
import styles from './TeacherChat.module.css';
import { t } from '../i18n';

const s = t.teacherChat;

export const dateFormat = new Intl.DateTimeFormat(t.locale, {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

/** Lo que el chat necesita del historial (lo da useClassroom). */
export interface ChatHistoryApi {
  list(): Promise<SessionSummary[]>;
  open(id: string): Promise<ChatSession | null>;
  startNew(): void;
}

/** Las conversaciones anteriores del proyecto: la más reciente arriba. */
export function HistoryList({
  history,
  onOpen,
}: {
  history: ChatHistoryApi;
  onOpen: (session: ChatSession) => void;
}) {
  const [items, setItems] = useState<SessionSummary[] | null>(null);

  useEffect(() => {
    let live = true;
    history.list().then(
      (list) => live && setItems(list),
      () => live && setItems([]),
    );
    return () => {
      live = false;
    };
  }, [history]);

  return (
    <div className={styles.history} data-testid="historial">
      <h3>{s.historyTitle}</h3>
      <p className={styles.historyNote}>{s.historyNote}</p>
      {items === null ? (
        <p className={styles.historyNote}>{s.historyLoading}</p>
      ) : items.length === 0 ? (
        <p className={styles.historyNote}>{s.historyEmpty}</p>
      ) : (
        <ul>
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => void history.open(item.id).then((found) => found && onOpen(found))}
              >
                <strong>{item.title}</strong>
                <span>
                  {dateFormat.format(item.updatedAt)} · {s.messageCount(item.count)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
