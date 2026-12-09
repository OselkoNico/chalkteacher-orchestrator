import { useEffect, useRef } from 'react';
import { isLongTask } from '../core/odd';
import { Composer } from './Composer';
import { Markdown } from './Markdown';
import type { TaskDraft } from '../core/teacherBot';
import { programadaLabel, teacherTitle, type Ficha } from '../core/teacherBrain';
import { Avatar } from './Avatar';
import type { ChatMessage } from '../useClassroom';
import type { Teacher } from '../useTeacher';
import { NoticeCard, type NoticeHandlers } from './NoticeCard';
import styles from './TeacherChat.module.css';

const timeFormat = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' });

const SUGGESTIONS = ['Nueva tarea', '¿Cómo va?', '¿Qué archivos tocan?', 'Ayuda'];
const REAL_SUGGESTIONS = ['¿Cómo va?', '¿Qué archivos tocan?'];

const BUDGET_WORDS: Record<Ficha['budget'], string> = {
  bajo: 'poco',
  medio: 'normal',
  alto: 'mucho',
};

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
  /** El profesor real, si estás en la app de escritorio. */
  teacher?: Teacher;
  /** Alumnos del aula, para enseñar quién hará la ficha. */
  who?: (ficha: Ficha) => string;
  /** Lo que hace falta para pintar y responder las tarjetas de avisos. */
  notices?: NoticeHandlers;
}

/**
 * Chat con el Profesor Búho: la conversación y, entre medias, las tarjetas de
 * avisos de los alumnos. Las tarjetas las pinta la app (no el modelo), se
 * pliegan al responderlas y se agrupan si llegan juntas.
 */
export function TeacherChat({ chat, draft, onSend, teacher, who, notices }: Props) {
  const real = teacher?.available === true;
  const config = teacher?.config ?? null;
  const title = teacherTitle(config);
  const listRef = useRef<HTMLOListElement>(null);

  // Baja al último mensaje cada vez que llega uno.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [chat.length, teacher?.thinking]);

  return (
    <section className={styles.chat} aria-label="Chat con el profesor">
      {teacher && !teacher.available && (
        <p className={styles.agentBar} data-testid="profesor-simulado">
          Elige el proyecto en la barra lateral para contratar a su profesor. Mientras, te atiende
          el profesor simulado.
        </p>
      )}
      <ol
        ref={listRef}
        className={styles.messages}
        role="log"
        aria-live="polite"
        data-testid="chat"
      >
        {chat.map((message) =>
          message.from === 'avisos' ? (
            notices && message.notices ? (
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
        {teacher?.thinking && (
          <li className={styles.teacher} data-testid="profesor-pensando">
            <span className={styles.avatar}>
              <Avatar animal={config?.animal ?? 'buho'} size={28} />
            </span>
            <div className={styles.bubble}>
              <p className={`${styles.text} ${styles.thinking}`}>
                Pensando…{teacher.activity ? ` ${teacher.activity}` : ''}
              </p>
            </div>
          </li>
        )}
      </ol>

      <Composer
        label="Mensaje para el profesor"
        placeholder={
          real
            ? `Cuéntale al ${title} qué quieres hacer y preparáis la ficha juntos…`
            : `Escribe al ${title}… («nueva tarea» para preparar una)`
        }
        onSend={onSend}
      >
        {real && teacher?.ficha ? (
          <FichaCard
            ficha={teacher.ficha}
            ready={teacher.ready}
            who={who?.(teacher.ficha) ?? ''}
            request={teacher.request}
            onConfirm={teacher.confirm}
            onCancel={teacher.cancel}
          />
        ) : real ? (
          <div className={styles.suggestions}>
            {REAL_SUGGESTIONS.map((suggestion) => (
              <button key={suggestion} type="button" onClick={() => onSend(suggestion)}>
                {suggestion}
              </button>
            ))}
          </div>
        ) : draft ? (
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

/** La ficha que va montando el profesor. Solo se apunta en la pizarra si la confirmas. */
function FichaCard({
  ficha,
  ready,
  who,
  request,
  onConfirm,
  onCancel,
}: {
  ficha: Ficha;
  ready: boolean;
  who: string;
  /** Tus palabras literales: le llegan al alumno tal cual. */
  request: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const long = isLongTask({ budget: ficha.budget, request });
  const rows: [string, string][] = [
    ...(request
      ? [
          [
            'Tu petición, literal',
            request.length > 280 ? `${request.slice(0, 280)}…` : request,
          ] as [string, string],
        ]
      : []),
    ['Qué hay que hacer', ficha.description],
    ['Terminada cuando', ficha.doneWhen],
    ['Para', `${who}${ficha.zone ? `, zona «${ficha.zone}»` : ''}`],
    ['Archivos', ficha.files?.join(', ') ?? 'los que hagan falta en la zona'],
    ['Límites', ficha.limits || 'ninguno'],
    [
      'Esfuerzo',
      `${BUDGET_WORDS[ficha.budget]}${long ? ' · tarea larga, con ficha para retomarla' : ''}`,
    ],
    ...(ficha.dependsOn.length > 0
      ? [['Espera a', ficha.dependsOn.join(', ')] as [string, string]]
      : []),
    ['Destino', destinationLabel(ficha)],
  ];
  return (
    <div
      className={ready ? `${styles.ficha} ${styles.fichaReady}` : styles.ficha}
      data-testid="ficha"
    >
      <div className={styles.fichaHead}>
        <strong>{ficha.title || 'Ficha sin título'}</strong>
        <span>{ready ? 'lista para apuntar' : 'en preparación'}</span>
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
        {ready && (
          <button type="button" className={styles.primary} onClick={onConfirm}>
            {confirmLabel(ficha)}
          </button>
        )}
        <button type="button" onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </div>
  );
}

function destinationLabel(ficha: Ficha): string {
  if (ficha.destination === 'baul') return 'baúl de ideas (arranca cuando la actives)';
  if (ficha.destination === 'programada')
    return `programada: pasa a la pizarra ${programadaLabel(ficha)}`;
  return 'pizarra (empieza en cuanto haya alguien libre)';
}

/** El botón dice adónde va la ficha. */
function confirmLabel(ficha: Ficha): string {
  if (ficha.destination === 'baul') return 'Guardar en el baúl de ideas';
  if (ficha.destination === 'programada') return `Programar ${programadaLabel(ficha)}`;
  return 'Apuntar en la pizarra';
}
