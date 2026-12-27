import { useEffect, useState, type ReactNode } from 'react';
import {
  animalName,
  DEFAULT_TEACHER,
  MEMORY_LIMITS,
  modelLabel,
  PERSONALITIES,
  teacherTitle,
  type Personality,
  type ModelOption,
  type TeacherAnimal,
  type TeacherConfig,
  type TeacherMemory,
} from '../core/teacherBrain';
import type { Effort } from '../core/types';
import type { Teacher } from '../useTeacher';
import { Avatar } from './Avatar';
import styles from './TeacherSettings.module.css';
import { t } from '../i18n';
import { MAX_TEACHERS } from '../core/classrooms';
import { SkillListSchema, type Skill } from '../core/skills';
import { desktopBridge } from '../desktop';

const s = t.teacherSettings;

const PROVIDERS: { id: TeacherConfig['provider']; name: string }[] = [
  { id: 'claude', name: 'Claude Code' },
  { id: 'codex', name: 'Codex' },
];
const EFFORTS: { id: Effort; name: string }[] = [
  { id: 'baja', name: s.efforts.baja },
  { id: 'media', name: s.efforts.media },
  { id: 'alta', name: s.efforts.alta },
];

interface Props {
  /** En la primera contratación, por qué paso de la bienvenida vas. */
  steps?: ReactNode;
  teacher: Teacher;
  /** Animales que se pueden contratar (ninguno de los alumnos). */
  hireable: readonly { id: TeacherAnimal; name: string }[];
  /** Nombre corto del proyecto, para decir de quién es el profesor. */
  project: string;
  onClose: () => void;
  /** Ya hay el máximo de profesores: aquí no se puede contratar otro. */
  full?: boolean;
  /** El aula está de vacaciones. */
  vacation?: boolean;
  onVacation?: (on: boolean) => void;
  /** Jubilar al profesor (pide confirmación en un diálogo del sistema). */
  onRetire?: () => void;
  /**
   * Contratar a otro profesor para otro proyecto: el formulario empieza vacío
   * y, al contratarlo, se elige su proyecto.
   */
  onHireNew?: (config: TeacherConfig) => void;
}

/**
 * El despacho del director: contratar al profesor del proyecto o cambiar con
 * qué piensa (IA, modelo y esfuerzo), y ordenar su memoria.
 */
export function TeacherSettings({
  steps,
  teacher,
  hireable,
  project,
  onClose,
  full = false,
  vacation = false,
  onVacation,
  onRetire,
  onHireNew,
}: Props) {
  const current = onHireNew ? null : teacher.config;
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
    draft.effort !== current.effort ||
    (draft.personality ?? 'directo') !== (current.personality ?? 'directo');

  function pickProvider(provider: TeacherConfig['provider']) {
    const list = teacher.models[provider];
    const model =
      provider === current?.provider
        ? current.model
        : (list[0]?.value ?? (provider === 'claude' ? 'opus' : DEFAULT_TEACHER.model));
    setDraft({ ...draft, provider, model });
  }

  return (
    <section className={styles.page} aria-label={s.label} data-testid="ajustes-profesor">
      <div className={styles.box}>
        {steps}
        <p className={styles.kicker}>{s.kicker}</p>
        <h3 className={styles.title}>
          {current
            ? s.titleSettings(teacherTitle(current))
            : onHireNew
              ? s.titleHireNew
              : s.titleHire(project)}
        </h3>
        <p className={styles.lead}>{s.lead}</p>
        {onHireNew && <p className={styles.note}>{s.hireNewNote}</p>}

        <fieldset className={styles.animals}>
          <legend>{current ? s.teacherLegend : s.candidates}</legend>
          {hireable.map((h) => (
            <button
              key={h.id}
              type="button"
              aria-pressed={draft.animal === h.id}
              onClick={() => setDraft({ ...draft, animal: h.id })}
            >
              <Avatar animal={h.id} size={56} />
              <span>{animalName(h.id)}</span>
            </button>
          ))}
        </fieldset>

        <div className={styles.row}>
          <label>
            {s.ai}
            <select
              aria-label={s.aiLabel}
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
            {s.model}
            <select
              aria-label={s.modelLabel}
              value={draft.model}
              onChange={(e) => setDraft({ ...draft, model: e.target.value })}
            >
              {models.map((m) => (
                <option key={m.value} value={m.value}>
                  {modelLabel(m)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {s.effort}
            <select
              aria-label={s.effortLabel}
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
        <p className={styles.note}>{s.modelNote}</p>

        <div className={styles.row}>
          <label>
            {s.personality}
            <select
              aria-label={s.personalityLabel}
              value={draft.personality ?? 'directo'}
              onChange={(e) => setDraft({ ...draft, personality: e.target.value as Personality })}
            >
              {PERSONALITIES.map((p) => (
                <option key={p} value={p}>
                  {s.personalities[p]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className={styles.note}>{s.personalityNote}</p>

        {otherAnimal && (
          <p className={styles.warning} role="status" data-testid="aviso-profesor">
            {s.replaces(animalName(draft.animal), teacherTitle(current), project)}
          </p>
        )}
        {otherAi && (
          <p className={styles.warning} role="status" data-testid="aviso-ia">
            {s.otherAi}
          </p>
        )}

        {current === null && full && (
          <p className={styles.warning} role="status" data-testid="aulas-llenas">
            {t.agentList.full(MAX_TEACHERS)}
          </p>
        )}

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.primary}
            disabled={!changed || (current === null && (hireable.length === 0 || full))}
            onClick={() => {
              if (onHireNew) {
                onHireNew(draft);
                return;
              }
              teacher.setConfig(draft);
              onClose();
            }}
          >
            {current
              ? s.saveChanges
              : onHireNew
                ? s.hireAndChoose(animalName(draft.animal))
                : s.hire(animalName(draft.animal))}
          </button>
        </div>

        {current && <SkillList />}

        {current && <MemoryEditor teacher={teacher} project={project} />}

        {current && (onVacation || onRetire) && (
          <div className={styles.memoryBox} data-testid="aula-profesor">
            <h4>{s.classroom}</h4>
            <p className={styles.note}>{s.vacationNote}</p>
            <p className={styles.note}>{s.retireNote}</p>
            <div className={styles.actions}>
              {onVacation && (
                <button type="button" onClick={() => onVacation(!vacation)}>
                  {vacation ? s.backFromVacation : s.vacation}
                </button>
              )}
              {onRetire && (
                <button type="button" className={styles.danger} onClick={onRetire}>
                  {s.retire}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

/** El modelo guardado sale aunque su CLI ya no lo liste, para no perderlo sin querer. */
function withCurrent(list: ModelOption[], model: string): ModelOption[] {
  return list.some((m) => m.value === model) ? list : [{ value: model, label: model }, ...list];
}

/** Las skills del proyecto tal como las ve el profesor: nombre, resumen y ruta. */
function SkillList() {
  const [skills, setSkills] = useState<Skill[] | null>(null);
  useEffect(() => {
    const bridge = desktopBridge();
    if (!bridge) return;
    let live = true;
    bridge.teacherSkills().then(
      (list) => {
        const parsed = SkillListSchema.safeParse(list);
        if (live) setSkills(parsed.success ? parsed.data : []);
      },
      () => live && setSkills([]),
    );
    return () => {
      live = false;
    };
  }, []);
  if (skills === null) return null;
  return (
    <div className={styles.memoryBox} data-testid="skills-profesor">
      <h4>{s.skills}</h4>
      <p className={styles.note}>{s.skillsNote}</p>
      {skills.length === 0 ? (
        <p className={styles.note}>{s.noSkills}</p>
      ) : (
        <ul className={styles.skills}>
          {skills.map((skill) => (
            <li key={skill.path}>
              <strong>{skill.name}</strong> <span>{skill.description}</span>
              <code>{skill.path}</code>
              {!skill.committed && <em className={styles.uncommitted}>{s.skillUncommitted}</em>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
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
      <h4>{s.memory}</h4>
      <p className={styles.note}>{s.memoryNote}</p>
      {field('general', s.memoryGeneral, s.memoryGeneralHint)}
      {field('proyecto', s.memoryProject(project), s.memoryProjectHint)}
      <div className={styles.actions}>
        {saved && <span className={styles.note}>{s.memorySaved}</span>}
        <button
          type="button"
          disabled={!dirty}
          onClick={() => {
            void teacher.setMemory(draft).then(setSaved);
          }}
        >
          {s.saveMemory}
        </button>
      </div>
    </div>
  );
}
