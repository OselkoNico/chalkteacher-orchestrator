import { useState } from 'react';
import {
  animalName,
  DEFAULT_TEACHER,
  MEMORY_LIMITS,
  teacherTitle,
  type ModelOption,
  type TeacherAnimal,
  type TeacherConfig,
  type TeacherMemory,
} from '../core/teacherBrain';
import type { Effort } from '../core/types';
import type { Teacher } from '../useTeacher';
import { ChalkAnimal } from './ChalkAnimal';
import styles from './TeacherSettings.module.css';

const PROVIDERS: { id: TeacherConfig['provider']; name: string }[] = [
  { id: 'claude', name: 'Claude Code' },
  { id: 'codex', name: 'Codex' },
];
const EFFORTS: { id: Effort; name: string }[] = [
  { id: 'baja', name: 'Bajo' },
  { id: 'media', name: 'Medio' },
  { id: 'alta', name: 'Alto' },
];

interface Props {
  teacher: Teacher;
  /** Animales que se pueden contratar (ninguno de los alumnos). */
  hireable: readonly { id: TeacherAnimal; name: string }[];
  /** Nombre corto del proyecto, para decir de quién es el profesor. */
  project: string;
  onClose: () => void;
}

/**
 * El despacho del director: contratar al profesor del proyecto o cambiar con
 * qué piensa (IA, modelo y esfuerzo), y ordenar su memoria.
 */
export function TeacherSettings({ teacher, hireable, project, onClose }: Props) {
  const current = teacher.config;
  const [draft, setDraft] = useState<TeacherConfig>(() => {
    if (current) return current;
    const first = hireable[0]?.id ?? DEFAULT_TEACHER.animal;
    return { ...DEFAULT_TEACHER, animal: first };
  });
  const models = withCurrent(teacher.models[draft.provider], draft.model);
  const otherAnimal = current !== null && draft.animal !== current.animal;
  const otherAi = current !== null && draft.provider !== current.provider;
  // Cambiar solo de animal también es un cambio: antes se olvidaba y el botón no se activaba.
  const changed =
    current === null ||
    otherAnimal ||
    otherAi ||
    draft.model !== current.model ||
    draft.effort !== current.effort;

  function pickProvider(provider: TeacherConfig['provider']) {
    const list = teacher.models[provider];
    const model =
      provider === current?.provider
        ? current.model
        : (list[0]?.value ?? (provider === 'claude' ? 'opus' : DEFAULT_TEACHER.model));
    setDraft({ ...draft, provider, model });
  }

  return (
    <section
      className={styles.page}
      aria-label="Ajustes del profesor"
      data-testid="ajustes-profesor"
    >
      <div className={styles.box}>
        <p className={styles.kicker}>Eres el director de la escuela</p>
        <h3 className={styles.title}>
          {current ? `Ajustes del ${teacherTitle(current)}` : `Contrata al profesor de ${project}`}
        </h3>
        <p className={styles.lead}>
          Cada proyecto tiene su profesor. Lee el proyecto, prepara contigo cada tarea y la apunta
          en la pizarra; los alumnos la hacen. Usa tu suscripción con el CLI oficial y solo puede
          leer el repositorio.
        </p>

        <fieldset className={styles.animals}>
          <legend>{current ? 'Profesor (puedes cambiarlo por otro libre)' : 'Candidatos'}</legend>
          {hireable.map((h) => (
            <button
              key={h.id}
              type="button"
              aria-pressed={draft.animal === h.id}
              onClick={() => setDraft({ ...draft, animal: h.id })}
            >
              <ChalkAnimal animal={h.id} size={34} />
              <span>{h.name}</span>
            </button>
          ))}
        </fieldset>

        <div className={styles.row}>
          <label>
            IA
            <select
              aria-label="IA del profesor"
              value={draft.provider}
              onChange={(e) => pickProvider(e.target.value as TeacherConfig['provider'])}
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
            <select
              aria-label="Modelo del profesor"
              value={draft.model}
              onChange={(e) => setDraft({ ...draft, model: e.target.value })}
            >
              {models.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Esfuerzo
            <select
              aria-label="Esfuerzo del profesor"
              value={draft.effort}
              onChange={(e) => setDraft({ ...draft, effort: e.target.value as Effort })}
            >
              {EFFORTS.map((effort) => (
                <option key={effort.id} value={effort.id}>
                  {effort.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className={styles.note}>
          Para planificar conviene un modelo potente: los alumnos ejecutan con modelos más baratos.
        </p>

        {otherAnimal && (
          <p className={styles.warning} role="status" data-testid="aviso-profesor">
            El Profesor {animalName(draft.animal)} sustituirá al {teacherTitle(current)} en{' '}
            {project}: el chat empieza de nuevo con su saludo. La memoria del proyecto se queda.
          </p>
        )}
        {otherAi && (
          <p className={styles.warning} role="status" data-testid="aviso-ia">
            Al cambiar de IA, la conversación en curso empieza de nuevo. Sus recuerdos no se
            pierden: los guarda Chalkteacher y se los da a la nueva IA al empezar.
          </p>
        )}

        <div className={styles.actions}>
          {current && (
            <button type="button" onClick={onClose}>
              Volver al chat
            </button>
          )}
          <button
            type="button"
            className={styles.primary}
            disabled={!changed || (current === null && hireable.length === 0)}
            onClick={() => {
              teacher.setConfig(draft);
              onClose();
            }}
          >
            {current ? 'Guardar cambios' : `Contratar al Profesor ${animalName(draft.animal)}`}
          </button>
        </div>

        {current && <MemoryEditor teacher={teacher} project={project} />}
      </div>
    </section>
  );
}

/** El modelo guardado sale aunque su CLI ya no lo liste, para no perderlo sin querer. */
function withCurrent(list: ModelOption[], model: string): ModelOption[] {
  return list.some((m) => m.value === model) ? list : [{ value: model, label: model }, ...list];
}

/** La memoria del profesor, en dos capas, con su tope a la vista. */
function MemoryEditor({ teacher, project }: { teacher: Teacher; project: string }) {
  const [draft, setDraft] = useState<TeacherMemory>(teacher.memory);
  const [saved, setSaved] = useState(false);
  const [lastSeen, setLastSeen] = useState(teacher.memory);
  // Si el profesor apunta algo nuevo mientras está abierto, se ve aquí.
  if (lastSeen !== teacher.memory) {
    setLastSeen(teacher.memory);
    setDraft(teacher.memory);
  }
  const dirty =
    draft.general !== teacher.memory.general || draft.proyecto !== teacher.memory.proyecto;

  const field = (key: keyof TeacherMemory, label: string, hint: string) => (
    <label className={styles.memory}>
      <span className={styles.memoryHead}>
        <span>{label}</span>
        <span className={draft[key].length > MEMORY_LIMITS[key] * 0.9 ? styles.full : undefined}>
          {draft[key].length} / {MEMORY_LIMITS[key]}
        </span>
      </span>
      <textarea
        aria-label={label}
        value={draft[key]}
        maxLength={MEMORY_LIMITS[key]}
        rows={5}
        placeholder={hint}
        onChange={(e) => {
          setSaved(false);
          setDraft({ ...draft, [key]: e.target.value });
        }}
      />
    </label>
  );

  return (
    <div className={styles.memoryBox} data-testid="memoria-profesor">
      <h4>Memoria</h4>
      <p className={styles.note}>
        El profesor la recibe al empezar cada conversación. Apunta él solo lo que le pidas recordar
        o lo que dejes claro; aquí puedes ordenarla. Tiene tope porque se paga en cada sesión: si se
        llena, te avisa y no borra nada.
      </p>
      {field(
        'general',
        'Cómo trabajas (todos los proyectos)',
        '- Prefiero tareas pequeñas y que me pregunte antes de tocar el diseño',
      )}
      {field('proyecto', `De este proyecto (${project})`, '- Las pruebas se pasan con npm test')}
      <div className={styles.actions}>
        {saved && <span className={styles.note}>Guardada.</span>}
        <button
          type="button"
          disabled={!dirty}
          onClick={() => {
            void teacher.setMemory(draft).then(setSaved);
          }}
        >
          Guardar memoria
        </button>
      </div>
    </div>
  );
}
