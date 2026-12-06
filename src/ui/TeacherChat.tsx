import { useEffect, useRef } from 'react';
import { Composer } from './Composer';
import { Owl } from './Owl';
import { Markdown } from './Markdown';
import type { TaskDraft } from '../core/teacherBot';
import { TEACHER_MODELS, type Ficha, type TeacherConfig } from '../core/teacherBrain';
import type { Effort } from '../core/types';
import type { ChatMessage } from '../useClassroom';
import type { Teacher } from '../useTeacher';
import styles from './TeacherChat.module.css';

const timeFormat = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' });

const SUGGESTIONS = ['Nueva tarea', '¿Cómo va?', '¿Qué archivos tocan?', 'Ayuda'];
const REAL_SUGGESTIONS = ['¿Cómo va?', '¿Qué archivos tocan?'];

const PROVIDERS: { id: TeacherConfig['provider']; name: string }[] = [
  { id: 'claude', name: 'Claude' },
  { id: 'codex', name: 'Codex' },
];
const EFFORTS: { id: Effort; name: string }[] = [
  { id: 'baja', name: 'esfuerzo bajo' },
  { id: 'media', name: 'esfuerzo medio' },
  { id: 'alta', name: 'esfuerzo alto' },
];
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
  /** Modelo de Codex de tu configuración, para sugerirlo. */
  codexModel?: string | null;
  /** Alumnos del aula, para enseñar quién hará la ficha. */
  who?: (ficha: Ficha) => string;
}

/**
 * Chat con el Profesor Búho. Solo hay conversación; las revisiones y los
 * avisos viven en la pizarra y en el panel del proyecto.
 */
export function TeacherChat({ chat, draft, onSend, teacher, codexModel, who }: Props) {
  const real = teacher?.available === true;
  const listRef = useRef<HTMLOListElement>(null);

  // Baja al último mensaje cada vez que llega uno.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [chat.length, teacher?.thinking]);

  return (
    <section className={styles.chat} aria-label="Chat con el profesor">
      {teacher && <TeacherAgent teacher={teacher} codexModel={codexModel ?? null} />}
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
        ))}
        {teacher?.thinking && (
          <li className={styles.teacher} data-testid="profesor-pensando">
            <span className={styles.avatar}>
              <Owl size={20} />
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
            ? 'Cuéntale al Profesor Búho qué quieres hacer y preparáis la ficha juntos…'
            : 'Escribe al Profesor Búho… («nueva tarea» para preparar una)'
        }
        onSend={onSend}
      >
        {real && teacher?.ficha ? (
          <FichaCard
            ficha={teacher.ficha}
            ready={teacher.ready}
            who={who?.(teacher.ficha) ?? ''}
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

/** Con qué agente piensa el profesor: IA, modelo y esfuerzo. Se cambia cuando quieras. */
function TeacherAgent({ teacher, codexModel }: { teacher: Teacher; codexModel: string | null }) {
  const { config, setConfig } = teacher;
  const suggestions =
    config.provider === 'codex' ? (codexModel ? [codexModel] : []) : TEACHER_MODELS.claude;
  if (!teacher.available) {
    return (
      <p className={styles.agentBar} data-testid="profesor-simulado">
        Profesor simulado: elige el repositorio del proyecto para que lo lea el profesor real.
      </p>
    );
  }
  return (
    <div className={styles.agentBar} data-testid="agente-profesor">
      <span>Piensa con</span>
      <select
        aria-label="IA del profesor"
        value={config.provider}
        disabled={teacher.thinking}
        onChange={(e) => {
          const provider = e.target.value as TeacherConfig['provider'];
          const model =
            provider === 'codex'
              ? (codexModel ?? 'gpt-5-codex')
              : (TEACHER_MODELS.claude[0] ?? 'opus');
          setConfig({ ...config, provider, model });
        }}
      >
        {PROVIDERS.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <input
        aria-label="Modelo del profesor"
        list="modelos-profesor"
        defaultValue={config.model}
        key={`${config.provider}-${config.model}`}
        disabled={teacher.thinking}
        size={12}
        onBlur={(e) => {
          const model = e.target.value.trim();
          if (model && model !== config.model) setConfig({ ...config, model });
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      <datalist id="modelos-profesor">
        {suggestions.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      <select
        aria-label="Esfuerzo del profesor"
        value={config.effort}
        disabled={teacher.thinking}
        onChange={(e) => setConfig({ ...config, effort: e.target.value as Effort })}
      >
        {EFFORTS.map((effort) => (
          <option key={effort.id} value={effort.id}>
            {effort.name}
          </option>
        ))}
      </select>
      <span className={styles.agentHint}>solo lee el repositorio</span>
    </div>
  );
}

/** La ficha que va montando el profesor. Solo se apunta en la pizarra si la confirmas. */
function FichaCard({
  ficha,
  ready,
  who,
  onConfirm,
  onCancel,
}: {
  ficha: Ficha;
  ready: boolean;
  who: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const rows: [string, string][] = [
    ['Qué hay que hacer', ficha.description],
    ['Terminada cuando', ficha.doneWhen],
    ['Para', `${who}${ficha.zone ? `, zona «${ficha.zone}»` : ''}`],
    ['Archivos', ficha.files?.join(', ') ?? 'los que hagan falta en la zona'],
    ['Límites', ficha.limits || 'ninguno'],
    ['Esfuerzo', BUDGET_WORDS[ficha.budget]],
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
            Apuntar en la pizarra
          </button>
        )}
        <button type="button" onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </div>
  );
}
