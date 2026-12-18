import { useEffect, useRef, useState } from 'react';
import { isLongTask } from '../core/odd';
import { Composer } from './Composer';
import { Markdown } from './Markdown';
import { isLocalCommand, programadaLabel, teacherTitle, type Ficha } from '../core/teacherBrain';
import { cronLabel } from '../core/cron';
import { Avatar } from './Avatar';
import type { ChatMessage } from '../useClassroom';
import type { Teacher } from '../useTeacher';
import { NoticeCard, type NoticeHandlers } from './NoticeCard';
import styles from './TeacherChat.module.css';
import { t } from '../i18n';
import type { ChatSession } from '../core/history';
import { dateFormat, HistoryList, type ChatHistoryApi } from './ChatHistory';
import { Greeting } from './Greeting';
import { parseSlash, SLASH_COMMANDS } from '../core/slashCommands';
import { slashEntries } from '../core/slashReplies';

const s = t.teacherChat;

const timeFormat = new Intl.DateTimeFormat(t.locale, { hour: '2-digit', minute: '2-digit' });

/** Lo que se contesta con código, sin gastar tokens. */
const SUGGESTIONS = s.suggestions;

interface Props {
  attachment: string;
  clearAttachment: () => void;
  chat: ChatMessage[];
  onSend: (text: string) => void;
  teacher: Teacher;
  /** Alumnos del aula, para enseñar quién hará la ficha. */
  who: (ficha: Ficha) => string;
  /** Nivel, modelo y esfuerzo con los que trabajará, según tu tabla. */
  plan: (ficha: Ficha) => string;
  /** Lo que hace falta para pintar y responder las tarjetas de avisos. */
  notices?: NoticeHandlers;
  /** Conversaciones guardadas de este proyecto (solo en la app de escritorio). */
  history?: ChatHistoryApi;
}

/**
 * Chat con el Profesor Búho: la conversación y, entre medias, las tarjetas de
 * avisos de los alumnos. Las tarjetas las pinta la app (no el modelo), se
 * pliegan al responderlas y se agrupan si llegan juntas.
 */
export function TeacherChat({
  attachment,
  clearAttachment,
  chat,
  onSend,
  teacher,
  who,
  plan,
  notices,
  history,
}: Props) {
  const ready = teacher.available;
  const config = teacher.config;
  const title = teacherTitle(config);
  const listRef = useRef<HTMLOListElement>(null);
  /** Mirando el historial: la lista, o una conversación antigua en solo lectura. */
  const [browsing, setBrowsing] = useState<'lista' | ChatSession | null>(null);
  const past = browsing !== null && browsing !== 'lista' ? browsing : null;
  const shown: readonly (ChatMessage | (ChatSession['lines'][number] & { id: number }))[] = past
    ? past.lines.map((line, i) => ({ ...line, id: i + 1 }))
    : chat;
  const talked = chat.some((m) => m.from === 'tu');
  const provider = config?.provider ?? 'claude';
  const commands = slashEntries(
    SLASH_COMMANDS[provider].filter((c) => !c.alias),
    provider,
  );

  /** /resume abre aquí mismo el historial; lo demás lo resuelve quien recibe el mensaje. */
  function send(text: string) {
    const slash = parseSlash(text, provider);
    if (slash.kind === 'command' && slash.command.action === 'resume' && history && ready) {
      setBrowsing('lista');
      return;
    }
    onSend(text);
  }

  // Baja al último mensaje cada vez que llega uno (o al abrir una antigua).
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [chat.length, teacher.thinking, past]);

  return (
    <section className={styles.chat} aria-label={s.label}>
      {!ready && (
        <p className={styles.agentBar} data-testid="sin-profesor">
          {s.noProject}
        </p>
      )}
      {ready && history && (
        <div className={styles.historyBar}>
          {browsing === null ? (
            <>
              <button type="button" onClick={() => setBrowsing('lista')}>
                {s.history}
              </button>
              <button
                type="button"
                onClick={history.startNew}
                disabled={!talked || teacher.thinking}
              >
                {s.newConversation}
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setBrowsing(null)}>
              {s.backToCurrent}
            </button>
          )}
          {past && <span>{s.pastConversation(dateFormat.format(past.startedAt))}</span>}
        </div>
      )}
      {ready && browsing === null && notices && <Greeting state={notices.state} />}
      {browsing === 'lista' && history ? (
        <HistoryList history={history} onOpen={setBrowsing} />
      ) : (
        <ol
          ref={listRef}
          className={styles.messages}
          role="log"
          aria-live="polite"
          data-testid="chat"
        >
          {shown.map((message) =>
            message.from === 'avisos' ? (
              notices && 'notices' in message && message.notices ? (
                <li key={message.id} className={styles.notice} data-from="avisos">
                  <NoticeCard notices={message.notices} handlers={notices} />
                </li>
              ) : null
            ) : (
              <li
                key={message.id}
                className={message.from === 'tu' ? styles.mine : styles.teacher}
                data-from={message.from}
              >
                {message.from === 'profesor' && (
                  <span className={styles.avatar}>
                    <Avatar animal={config?.animal ?? 'buho'} size={28} />
                  </span>
                )}
                <div className={styles.bubble}>
                  {message.from === 'profesor' && (
                    <span className={styles.who}>
                      {title} · <time>{timeFormat.format(message.at)}</time>
                      {message.meta ? ` · ${message.meta}` : ''}
                    </span>
                  )}
                  {message.markdown ? (
                    <Markdown text={message.text} />
                  ) : (
                    <p className={styles.text}>{message.text}</p>
                  )}
                </div>
              </li>
            ),
          )}
          {teacher.thinking && !past && (
            <li className={styles.teacher} data-testid="profesor-pensando">
              <span className={styles.avatar}>
                <Avatar animal={config?.animal ?? 'buho'} size={28} />
              </span>
              <div className={styles.bubble}>
                <p className={`${styles.text} ${styles.thinking}`}>
                  {s.thinking}
                  {teacher.activity ? ` ${teacher.activity}` : ''}
                </p>
              </div>
            </li>
          )}
        </ol>
      )}

      {browsing === null && (
        <Composer
          attachment={attachment}
          clearAttachment={clearAttachment}
          label={s.composerLabel}
          placeholder={s.composerPlaceholder(title)}
          onSend={send}
          commands={commands}
        >
          {ready && teacher.ficha ? (
            <FichaCard
              ficha={teacher.ficha}
              ready={teacher.ready}
              who={who(teacher.ficha)}
              plan={plan(teacher.ficha)}
              request={teacher.request}
              onConfirm={teacher.confirm}
              onCancel={teacher.cancel}
              onToggleGate={teacher.toggleGate}
            />
          ) : (
            <div className={styles.suggestions}>
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() =>
                    isLocalCommand(suggestion)
                      ? onSend(suggestion)
                      : window.dispatchEvent(
                          new CustomEvent('chalk-example', { detail: suggestion }),
                        )
                  }
                >
                  {suggestion}
                </button>
              ))}
            </div>
          )}
        </Composer>
      )}
    </section>
  );
}

/** La ficha que va montando el profesor. Solo se apunta en la pizarra si la confirmas. */
function FichaCard({
  ficha,
  ready,
  who,
  plan,
  request,
  onConfirm,
  onCancel,
  onToggleGate,
}: {
  ficha: Ficha;
  ready: boolean;
  who: string;
  plan: string;
  /** Tus palabras literales: le llegan al alumno tal cual. */
  request: string | null;
  onConfirm: () => void;
  onCancel: () => void;
  /** Tú decides si se para a proponer su plan, diga lo que diga el profesor. */
  onToggleGate?: () => void;
}) {
  const long = isLongTask({ budget: ficha.budget, request });
  const rows: [string, string][] = [
    ...(request
      ? [
          [s.rows.request, request.length > 280 ? `${request.slice(0, 280)}…` : request] as [
            string,
            string,
          ],
        ]
      : []),
    [s.rows.what, ficha.description],
    [s.rows.doneWhen, ficha.doneWhen],
    [s.rows.for, `${who}${ficha.zone ? s.zone(ficha.zone) : ''}`],
    [s.rows.files, ficha.files?.join(', ') ?? s.anyFiles],
    [s.rows.limits, ficha.limits || s.noLimits],
    [s.rows.level, `${plan}${long ? s.longTask : ''}`],
    [t.gate.row, ficha.gate ? t.gate.rowOn : t.gate.rowOff],
    ...(ficha.dependsOn.length > 0
      ? [[s.rows.waitsFor, ficha.dependsOn.join(', ')] as [string, string]]
      : []),
    [s.rows.destination, destinationLabel(ficha)],
  ];
  return (
    <div
      className={ready ? `${styles.ficha} ${styles.fichaReady}` : styles.ficha}
      data-testid="ficha"
    >
      <div className={styles.fichaHead}>
        <strong>{ficha.title || s.untitled}</strong>
        <span>{ready ? s.ready : s.drafting}</span>
      </div>
      {ready && (
        <dl className={styles.fichaRows}>
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value || '—'}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className={styles.fichaActions}>
        {ready && onToggleGate && (
          <label className={styles.gateToggle}>
            <input type="checkbox" checked={ficha.gate} onChange={onToggleGate} />
            {t.gate.toggle}
          </label>
        )}
        {ready && (
          <button type="button" className={styles.primary} onClick={onConfirm}>
            {confirmLabel(ficha)}
          </button>
        )}
        <button type="button" onClick={onCancel}>
          {s.cancel}
        </button>
      </div>
    </div>
  );
}

function destinationLabel(ficha: Ficha): string {
  if (ficha.destination === 'baul') return s.toIdeas;
  if (ficha.destination === 'programada') return s.toScheduled(programadaLabel(ficha));
  if (ficha.destination === 'automatizacion') return s.toAutomation(cronLabel(ficha.repeat ?? ''));
  return s.toBoard;
}

/** El botón dice adónde va la ficha. */
function confirmLabel(ficha: Ficha): string {
  if (ficha.destination === 'baul') return s.saveToIdeas;
  if (ficha.destination === 'programada') return s.schedule(programadaLabel(ficha));
  if (ficha.destination === 'automatizacion') return s.automate(cronLabel(ficha.repeat ?? ''));
  return s.addToBoard;
}
