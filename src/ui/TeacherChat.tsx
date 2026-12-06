import { useEffect, useRef, useState } from 'react';
import { Composer } from './Composer';
import { Markdown } from './Markdown';
import type { TaskDraft } from '../core/teacherBot';
import {
  DEFAULT_TEACHER,
  TEACHER_MODELS,
  teacherTitle,
  type Ficha,
  type TeacherConfig,
} from '../core/teacherBrain';
import { TeacherAvatar } from './TeacherAvatar';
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
  /** Animales que se pueden contratar como profesor (ninguno de los alumnos). */
  hireable?: readonly { animal: string; name: string }[];
}

/**
 * Chat con el Profesor Búho. Solo hay conversación; las revisiones y los
 * avisos viven en la pizarra y en el panel del proyecto.
 */
export function TeacherChat({
  chat,
  draft,
  onSend,
  teacher,
  codexModel,
  who,
  hireable = [],
}: Props) {
  const real = teacher?.available === true;
  const config = teacher?.config ?? null;
  const title = teacherTitle(config);
  const listRef = useRef<HTMLOListElement>(null);

  // Baja al último mensaje cada vez que llega uno.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [chat.length, teacher?.thinking]);

  if (teacher?.mustHire) {
    return <HireCard teacher={teacher} hireable={hireable} codexModel={codexModel ?? null} />;
  }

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
                <TeacherAvatar animal={config?.animal} size={20} />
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
        ))}
        {teacher?.thinking && (
          <li className={styles.teacher} data-testid="profesor-pensando">
            <span className={styles.avatar}>
              <TeacherAvatar animal={config?.animal} size={20} />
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

/** El profesor contratado y con qué piensa. El modelo y el esfuerzo se cambian aquí mismo. */
function TeacherAgent({ teacher, codexModel }: { teacher: Teacher; codexModel: string | null }) {
  const { config, setConfig } = teacher;
  if (!config) return null;
  if (!teacher.available) {
    return (
      <p className={styles.agentBar} data-testid="profesor-simulado">
        Elige el repositorio del proyecto para que el {teacherTitle(config)} pueda leerlo.
      </p>
    );
  }
  return (
    <div className={styles.agentBar} data-testid="agente-profesor">
      <span>
        {teacherTitle(config)} · {config.provider === 'claude' ? 'Claude' : 'Codex'}
      </span>
      <ModelInput
        config={config}
        codexModel={codexModel}
        disabled={teacher.thinking}
        onChange={setConfig}
      />
      <EffortSelect config={config} disabled={teacher.thinking} onChange={setConfig} />
      <span className={styles.agentHint}>solo lee el repositorio</span>
      <button type="button" disabled={teacher.thinking} onClick={() => teacher.setHiring(true)}>
        Contratar a otro
      </button>
    </div>
  );
}

function ModelInput({
  config,
  codexModel,
  disabled,
  onChange,
}: {
  config: TeacherConfig;
  codexModel: string | null;
  disabled: boolean;
  onChange: (config: TeacherConfig) => void;
}) {
  const suggestions =
    config.provider === 'codex' ? (codexModel ? [codexModel] : []) : TEACHER_MODELS.claude;
  return (
    <>
      <input
        aria-label="Modelo del profesor"
        list="modelos-profesor"
        defaultValue={config.model}
        key={`${config.provider}-${config.model}`}
        disabled={disabled}
        size={12}
        onBlur={(e) => {
          const model = e.target.value.trim();
          if (model && model !== config.model) onChange({ ...config, model });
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
    </>
  );
}

function EffortSelect({
  config,
  disabled,
  onChange,
}: {
  config: TeacherConfig;
  disabled: boolean;
  onChange: (config: TeacherConfig) => void;
}) {
  return (
    <select
      aria-label="Esfuerzo del profesor"
      value={config.effort}
      disabled={disabled}
      onChange={(e) => onChange({ ...config, effort: e.target.value as Effort })}
    >
      {EFFORTS.map((effort) => (
        <option key={effort.id} value={effort.id}>
          {effort.name}
        </option>
      ))}
    </select>
  );
}

/**
 * Eres el director de la escuela y contratas al profesor: su animal (nunca uno
 * de los alumnos), la IA con la que piensa, el modelo y el esfuerzo.
 */
function HireCard({
  teacher,
  hireable,
  codexModel,
}: {
  teacher: Teacher;
  hireable: readonly { animal: string; name: string }[];
  codexModel: string | null;
}) {
  const current = teacher.config;
  const first = hireable.find((h) => h.animal === current?.animal) ?? hireable[0];
  const [draft, setDraft] = useState<TeacherConfig>(() => ({
    ...(current ?? DEFAULT_TEACHER),
    animal: first?.animal ?? DEFAULT_TEACHER.animal,
    name: first?.name ?? DEFAULT_TEACHER.name,
  }));
  return (
    <section className={styles.hire} aria-label="Contratar profesor" data-testid="contratar">
      <div className={styles.hireBox}>
        <p className={styles.hireKicker}>Eres el director de la escuela</p>
        <h3>{current ? 'Contrata a otro profesor' : 'Contrata a un profesor'}</h3>
        <p className={styles.hireLead}>
          El profesor lee tu proyecto, prepara contigo cada tarea y la apunta en la pizarra. Los
          alumnos la hacen. Elige quién será y con qué IA piensa.
        </p>

        <fieldset className={styles.animals}>
          <legend>Candidatos</legend>
          {hireable.map((h) => (
            <button
              key={h.animal}
              type="button"
              aria-pressed={draft.animal === h.animal}
              onClick={() => setDraft({ ...draft, animal: h.animal, name: h.name })}
            >
              <TeacherAvatar animal={h.animal} size={30} />
              <span>{h.name}</span>
            </button>
          ))}
        </fieldset>

        <div className={styles.hireRow}>
          <label>
            IA
            <select
              aria-label="IA del profesor"
              value={draft.provider}
              onChange={(e) => {
                const provider = e.target.value as TeacherConfig['provider'];
                const model =
                  provider === 'codex'
                    ? (codexModel ?? 'gpt-5-codex')
                    : (TEACHER_MODELS.claude[0] ?? 'opus');
                setDraft({ ...draft, provider, model });
              }}
            >
              {PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Modelo
            <ModelInput
              config={draft}
              codexModel={codexModel}
              disabled={false}
              onChange={setDraft}
            />
          </label>
          <label>
            Esfuerzo
            <EffortSelect config={draft} disabled={false} onChange={setDraft} />
          </label>
        </div>
        <p className={styles.hireNote}>
          Usa tu suscripción con el CLI oficial y solo puede leer el repositorio. Para planificar
          conviene un modelo potente; los alumnos ejecutan con modelos más baratos.
        </p>

        <div className={styles.hireActions}>
          {current && (
            <button type="button" onClick={() => teacher.setHiring(false)}>
              Seguir con el {teacherTitle(current)}
            </button>
          )}
          <button
            type="button"
            className={styles.primary}
            disabled={hireable.length === 0}
            onClick={() => teacher.setConfig(draft)}
          >
            Contratar al Profesor {draft.name}
          </button>
        </div>
      </div>
    </section>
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
