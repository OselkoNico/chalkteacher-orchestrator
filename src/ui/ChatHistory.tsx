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
  const [attempt, retry] = useState(0);
  const [query, filter] = useState('');
  const [matching, results] = useState<string[]>([]);
  const [failed, fail] = useState(false);
  const [items, setItems] = useState<SessionSummary[] | null>(null);

  useEffect(() => {
    let live = true;
    history.list().then(
      (list) => live && setItems(list),
      () => live && fail(true),
    );
    return () => {
      live = false;
    };
  }, [history, attempt]);

  useEffect(() => {
    if (!items || !query) return;
    let live = true;
    const timeout = setTimeout(() => {
      void (async () => {
        const found: string[] = [];
        for (const item of items) {
          if (!live) return;
          const past = await history.open(item.id);
          if (past?.lines.some((x) => x.text.toLowerCase().includes(query.toLowerCase())))
            found.push(item.id);
        }
        if (live) results(found);
      })().catch(() => {
        if (live) fail(true);
      });
    }, 200);
    return () => {
      live = false;
      clearTimeout(timeout);
    };
  }, [history, items, query]);
  return (
    <div className={styles.history} data-testid="historial">
      <h3>{s.historyTitle}</h3>
      <p className={styles.historyNote}>{s.historyNote}</p>
      <input
        type="search"
        aria-label={t.historySearch}
        placeholder={t.historySearch}
        value={query}
        onChange={(e) => {
          results([]);
          filter(e.target.value);
        }}
      />
      {failed ? (
        <button
          onClick={() => {
            fail(false);
            retry(attempt + 1);
          }}
        >
          {t.loadFailed}
        </button>
      ) : items === null ? (
        <p className={styles.historyNote}>{s.historyLoading}</p>
      ) : items.length === 0 ? (
        <p className={styles.historyNote}>{s.historyEmpty}</p>
      ) : (
        <ul>
          {items
            .filter(
              (x) =>
                !query ||
                matching.includes(x.id) ||
                x.title.toLowerCase().includes(query.toLowerCase()),
            )
            .map((item) => (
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
