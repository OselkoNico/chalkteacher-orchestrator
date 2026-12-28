import { z } from 'zod';
import { cronProblem } from './automations';
import { briefsFor } from './notices';
import { validateNewTask } from './engine';
import { REQUEST_MAX } from './odd';
import { RealProviderSchema, SessionIdSchema } from './live';
import { EFFORT_WORDS, LEVEL_WORDS, planLabel, resolveLevel, type LevelTable } from './levels';
import {
  BudgetSchema,
  EffortSchema,
  UsageSchema,
  type ClassroomState,
  type NewTaskInput,
  type TeacherDoer,
} from './types';
import { t } from '../i18n';
import { animalLabel, studentName } from './avatars';
import { SKILL_KEEPER_RULE, skillsIndex, type Skill } from './skills';

/**
 * El Profesor Búho real. Un modelo caro (Opus, con el CLI de Claude Code y tu
 * suscripción) lee el repositorio en modo de solo lectura y conversa contigo
 * para montar la ficha de una tarea. Nunca toca la pizarra: devuelve la ficha
 * en JSON, la app la valida con Zod y solo se apunta cuando tú la confirmas.
 * Lo que no merece alumno lo hace él mismo (doItMyself): la app lo apunta ya
 * como una tarea suya, que va por su carpeta y su rama y acaba en Revisar.
 *
 * Para ahorrar tokens, lo que el código ya sabe hacer («¿cómo va?», «aprueba
 * T1»…) no llega al modelo, y cada ficha sigue la misma sesión del CLI, así no
 * vuelve a leer el repositorio en cada mensaje.
 */

/** Texto recortado a su máximo: el modelo puede pasarse y no por eso se pierde la ficha. */
const clip = (max: number) => z.string().transform((value) => value.slice(0, max));

export const FichaSchema = z.object({
  title: clip(120),
  description: clip(2000),
  doneWhen: clip(500),
  zone: clip(60),
  /** null: los que hagan falta en la zona. */
  files: z
    .array(clip(120))
    .nullable()
    .transform((files) => files?.slice(0, 20) ?? null),
  limits: clip(500),
  budget: BudgetSchema,
  /** Puerta de decisión: que proponga su plan y espere a que decidas. */
  gate: z.boolean().catch(false).default(false),
  providerId: clip(30).nullable(),
  assignedAgentId: clip(60).nullable(),
  /** Tareas que tienen que terminar antes (ids como «T3»). */
  dependsOn: z
    .array(clip(12))
    .nullable()
    .catch(null)
    .default(null)
    .transform((ids) => ids?.slice(0, 10) ?? []),
  /** Adónde va: la pizarra (ahora), el baúl de ideas o programada para una hora o para cuando termine otra. */
  destination: z.enum(['pizarra', 'baul', 'programada', 'automatizacion']).default('pizarra'),
  /** Para las programadas: fecha y hora locales, «2026-12-07T09:30». */
  scheduledAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
    .nullable()
    .catch(null)
    .default(null),
  /** Para las automatizaciones: el horario en cron de cinco campos, hora local. */
  repeat: z.string().max(100).nullable().catch(null).default(null),
});
/** La ficha que va montando el profesor. Todo lo que falta va vacío o null. */
export type Ficha = z.infer<typeof FichaSchema>;

/** Lo que contesta el modelo en cada turno. */
export const TeacherReplySchema = z.object({
  /** Lo que dice el profesor, en markdown y en español. */
  reply: z
    .string()
    .min(1)
    .transform((value) => value.slice(0, 8000)),
  /** La ficha tal como va, o null si aún no hay tarea entre manos. */
  ficha: FichaSchema.nullable(),
  /** La ficha está completa y hay que enseñártela para que la confirmes. */
  ready: z.boolean(),
  /**
   * No merece alumno: la hace el propio profesor, en su carpeta y su rama, y
   * la entrega pasa por Revisar. Se lanza sin esperar a que confirmes la ficha.
   */
  doItMyself: z.boolean().catch(false).default(false),
  /** Lo que quiere recordar para siempre: cómo trabajas (general) o algo de este proyecto. */
  remember: z
    .array(z.object({ scope: z.enum(['general', 'proyecto']), text: clip(300) }))
    .default([])
    .transform((items) => items.slice(0, 5)),
});
export type TeacherReply = z.infer<typeof TeacherReplySchema>;

/**
 * El mismo esquema, como JSON Schema para el CLI (`--json-schema` en Claude,
 * `--output-schema` en Codex). Sin longitudes máximas, que el modo estricto de
 * Codex no admite: los recortes los hace Zod al leerlo.
 */
export const TEACHER_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reply', 'ficha', 'ready', 'doItMyself', 'remember'],
  properties: {
    remember: {
      type: 'array',
      description:
        'Casi siempre vacío. Solo hechos duraderos que Osel te pida recordar o que deje claros: general = cómo trabaja él; proyecto = de este repositorio.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['scope', 'text'],
        properties: {
          scope: { type: 'string', enum: ['general', 'proyecto'] },
          text: { type: 'string' },
        },
      },
    },
    reply: { type: 'string', description: 'Tu mensaje para Osel, en español y markdown breve.' },
    ready: {
      type: 'boolean',
      description: 'true solo cuando la ficha está completa y quieres que Osel la confirme.',
    },
    doItMyself: {
      type: 'boolean',
      description:
        'true si la tarea es pequeña y la haces tú mismo: la ficha debe estar completa (ready=true). La app la lanza ya contigo y la entrega pasa por Revisar.',
    },
    ficha: {
      anyOf: [
        { type: 'null' },
        {
          type: 'object',
          additionalProperties: false,
          required: [
            'title',
            'description',
            'doneWhen',
            'zone',
            'files',
            'limits',
            'budget',
            'gate',
            'providerId',
            'assignedAgentId',
            'dependsOn',
            'destination',
            'scheduledAt',
            'repeat',
          ],
          properties: {
            title: { type: 'string' },
            description: { type: 'string' },
            doneWhen: { type: 'string' },
            zone: { type: 'string' },
            files: { anyOf: [{ type: 'null' }, { type: 'array', items: { type: 'string' } }] },
            limits: { type: 'string' },
            budget: { type: 'string', enum: ['bajo', 'medio', 'alto'] },
            gate: { type: 'boolean' },
            providerId: { anyOf: [{ type: 'null' }, { type: 'string' }] },
            assignedAgentId: { anyOf: [{ type: 'null' }, { type: 'string' }] },
            dependsOn: {
              anyOf: [{ type: 'null' }, { type: 'array', items: { type: 'string' } }],
              description: 'Ids de tareas abiertas que deben terminar antes («T3»), o null.',
            },
            destination: {
              type: 'string',
              enum: ['pizarra', 'baul', 'programada', 'automatizacion'],
            },
            scheduledAt: {
              anyOf: [{ type: 'null' }, { type: 'string' }],
              description:
                'Solo si destination es programada: fecha y hora local, AAAA-MM-DDTHH:MM. null si solo espera a que terminen sus dependsOn.',
            },
            repeat: {
              anyOf: [{ type: 'null' }, { type: 'string' }],
              description:
                'Solo si destination es automatizacion: horario cron de cinco campos en hora local («0 9 * * 1» = cada lunes a las 9). Como mucho, una vez por hora. null en lo demás.',
            },
          },
        },
      ],
    },
  },
} as const;

/**
 * Los animales que puedes contratar como profesor, todos dibujados a tiza.
 * Ninguno es de los alumnos: profesor y alumnos nunca se confunden.
 */
export const TEACHER_ANIMALS = [
  { id: 'buho', name: 'Búho' },
  { id: 'leon', name: 'León' },
  { id: 'oso', name: 'Oso' },
  { id: 'lobo', name: 'Lobo' },
  { id: 'elefante', name: 'Elefante' },
  { id: 'pulpo', name: 'Pulpo' },
  { id: 'erizo', name: 'Erizo' },
] as const;
export const TeacherAnimalSchema = z.enum([
  'buho',
  'leon',
  'oso',
  'lobo',
  'elefante',
  'pulpo',
  'erizo',
]);
export type TeacherAnimal = z.infer<typeof TeacherAnimalSchema>;

/**
 * Los que se pueden contratar en esta aula: ninguno que ya sea alumno ni
 * profesor de otro proyecto.
 */
export function hireableAnimals(state: ClassroomState, otherTeachers: readonly string[] = []) {
  // Se compara por id, que no cambia con el idioma.
  const students = new Set<string>(state.agents.map((a) => a.animal));
  return TEACHER_ANIMALS.filter((x) => !students.has(x.id) && !otherTeachers.includes(x.id));
}

export function animalName(animal: TeacherAnimal): string {
  return animalLabel(animal, TEACHER_ANIMALS.find((x) => x.id === animal)?.name ?? 'Búho');
}

/**
 * Cómo habla el profesor. Solo cambia el tono de sus mensajes, nunca las
 * reglas de la ficha ni del reparto. Sin elegir, directo (el de siempre).
 */
export const PERSONALITIES = ['directo', 'didactico', 'cercano', 'exigente'] as const;
export const PersonalitySchema = z.enum(PERSONALITIES);
export type Personality = z.infer<typeof PersonalitySchema>;

/** Una línea por personalidad: se paga en cada sesión, así que corta. */
const PERSONALITY_PROMPT: Record<Personality, string | null> = {
  directo: null,
  didactico:
    'Tu personalidad: didáctico. Cuando propongas algo, explica en una o dos frases por qué, para que Osel aprenda; sin sermones ni teoría que no pida.',
  cercano:
    'Tu personalidad: cercano y animado. Tono cálido y algún guiño de aula, sin perder la brevedad.',
  exigente:
    'Tu personalidad: exigente. Cuestiona las peticiones vagas y no des la ficha por lista hasta que doneWhen sea comprobable.',
};

/** El profesor de un proyecto: su animal, con qué piensa (IA, modelo y esfuerzo) y su tono. */
export const TeacherConfigSchema = z.object({
  animal: TeacherAnimalSchema,
  provider: RealProviderSchema,
  model: z.string().regex(/^[\w.:/[\]-]{1,80}$/, 'Nombre de modelo no válido'),
  effort: EffortSchema,
  /** Sin ella, directo: así los profesores guardados antes siguen igual. */
  personality: PersonalitySchema.optional(),
});
export type TeacherConfig = z.infer<typeof TeacherConfigSchema>;

/** El planificador es el modelo caro; los alumnos ejecutan con los baratos. */
export const DEFAULT_TEACHER: TeacherConfig = {
  animal: 'buho',
  provider: 'claude',
  model: 'opus',
  effort: 'media',
};

/** Un modelo que se puede elegir, con el nombre que enseña su CLI. */
export const ModelOptionSchema = z.object({
  value: z.string().regex(/^[\w.:/[\]-]{1,80}$/),
  label: z.string().max(120),
});
export type ModelOption = z.infer<typeof ModelOptionSchema>;

/** Los alias de Claude Code, que siempre apuntan al último modelo de cada familia. */
const CLAUDE_ALIASES = ['opus', 'sonnet', 'haiku'];

/** El nombre de un modelo en la interfaz: «Opus (el último)» para los alias. */
export function modelLabel(option: ModelOption): string {
  return CLAUDE_ALIASES.includes(option.value) ? t.ficha.latest(option.label) : option.label;
}
export const TeacherModelsSchema = z.object({
  claude: z.array(ModelOptionSchema).max(50),
  codex: z.array(ModelOptionSchema).max(50),
});
export type TeacherModels = z.infer<typeof TeacherModelsSchema>;

/**
 * La memoria del profesor, en dos capas: cómo trabajas tú (vale para todos los
 * proyectos) y lo que ha aprendido de este proyecto. Es pequeña y con tope
 * porque se paga en cada sesión. La guarda la app, no la IA: cambiar de IA o
 * de modelo no la pierde. Si se llena, no se borra nada en silencio.
 */
export const MEMORY_LIMITS = { general: 1500, proyecto: 2500 } as const;
export const TeacherMemorySchema = z.object({
  general: z.string().max(MEMORY_LIMITS.general),
  proyecto: z.string().max(MEMORY_LIMITS.proyecto),
});
export type TeacherMemory = z.infer<typeof TeacherMemorySchema>;
export const EMPTY_MEMORY: TeacherMemory = { general: '', proyecto: '' };

/** Añade lo que quiere recordar sin pasar del tope; lo que no cabe se dice, no se tira. */
export function remember(
  memory: TeacherMemory,
  items: readonly { scope: keyof TeacherMemory; text: string }[],
): { memory: TeacherMemory; saved: string[]; full: string[] } {
  const next = { ...memory };
  const saved: string[] = [];
  const full: string[] = [];
  for (const item of items) {
    const text = item.text.replace(/\s+/g, ' ').trim();
    if (text === '' || next[item.scope].includes(text)) continue;
    const added = `${next[item.scope]}${next[item.scope] ? '\n' : ''}- ${text}`;
    if (added.length > MEMORY_LIMITS[item.scope]) full.push(text);
    else {
      next[item.scope] = added;
      saved.push(text);
    }
  }
  return { memory: next, saved, full };
}

/** Lo que la ventana pide al proceso principal en cada turno. */
export const TeacherAskSchema = z.object({
  config: TeacherConfigSchema,
  prompt: z.string().min(1).max(12_000),
  /** La sesión de esta ficha, para no releer el repositorio. null: empezar. */
  sessionId: SessionIdSchema.nullable(),
});
export type TeacherAsk = z.infer<typeof TeacherAskSchema>;

export const TeacherResultSchema = z.object({
  ok: z.boolean(),
  answer: TeacherReplySchema.nullable(),
  error: z.string().max(2000).nullable(),
  sessionId: SessionIdSchema.nullable(),
  usage: UsageSchema.nullable(),
  model: z.string().max(80).nullable(),
  /** Lo que ha guardado en su memoria este turno, y lo que no cabía. */
  remembered: z.array(z.string().max(300)).max(5).default([]),
  memoryFull: z.array(z.string().max(300)).max(5).default([]),
});
export type TeacherResult = z.infer<typeof TeacherResultSchema>;

/** Lo que está mirando mientras piensa, para enseñarlo en el chat. */
export const TeacherActivitySchema = z.object({ text: z.string().max(300) });
export type TeacherActivity = z.infer<typeof TeacherActivitySchema>;

/** Las instrucciones fijas del profesor. Cortas: se pagan en cada sesión. */
export function teacherSystemPrompt(
  name: string,
  memory: TeacherMemory = EMPTY_MEMORY,
  extras: { personality?: Personality | undefined; skills?: readonly Skill[]; notes?: string } = {},
): string {
  const lines = [
    `Eres el Profesor ${name} de Chalkteacher, una escuela donde alumnos de IA (Claude Code, Codex…) hacen tareas de programación en el repositorio de Osel, que es el director y te ha contratado.`,
    'Tu trabajo: conversar con Osel para preparar la ficha de UNA tarea autocontenida que un alumno pueda hacer sin preguntar. Tú no repartes (la app reparte con código), pero lo que no merece alumno lo haces tú mismo.',
    'Mientras habláis estás en la raíz del repositorio con herramientas de solo lectura (Read, Glob, Grep). Úsalas con cabeza: mira solo lo necesario para concretar archivos, zona y criterio, sin recorrer todo el proyecto. Lo que ya leíste en esta sesión no lo vuelvas a leer.',
    'Una ficha completa tiene: title (corto), description (dónde y cómo; que el alumno no tenga que explorar), doneWhen (comprobable: pruebas, comportamiento), zone (una palabra: la carpeta o módulo; dos tareas de la misma zona no van a la vez), files (rutas relativas reales que puede tocar, o null si son las que hagan falta), limits (lo que no debe hacer), budget (el nivel de la tarea: bajo para cambios pequeños y claros, medio para lo normal, alto para lo difícil o largo; la app lo traduce a modelo y esfuerzo con la tabla de Osel, tú solo eliges el nivel), gate (puerta de decisión: true si conviene que el alumno proponga su plan y espere a que Osel decida antes de tocar nada, por ejemplo cuando hay que elegir un enfoque o el cambio es delicado; false en lo demás, y true siempre que Osel lo pida), providerId y assignedAgentId (de la lista del aula, o null si da igual; en una idea para el baúl, null salvo que Osel diga la IA: se elige al mandarla a la pizarra).',
    'Propón tú lo razonable a partir del código y pregunta solo lo que no puedas deducir, de una o dos cosas por mensaje.',
    'Reparto proporcional, para no gastar tokens en vano. Lo pequeño y ya entendido (sabes dónde va y se haría en minutos) no merece alumno: hazlo tú. Escribe la ficha completa como para un alumno, con el cambio exacto en description (archivo, qué cambiar y por qué), budget bajo, destino pizarra, y pon doItMyself=true y ready=true: la app la lanza al momento contigo, con tus herramientas de escribir, en tu propia carpeta y rama, con la misma lista negra y los mismos permisos que un alumno, y la entrega pasa por Revisar. En reply di en una frase que lo haces tú. Nunca le pidas a Osel que haga él el cambio. Si él quiere un alumno, ficha normal con doItMyself=false. Varias fichas solo con motivo: entender algo grande (una primera ficha de solo informe para un alumno barato), partes independientes que no tocan los mismos archivos y pueden ir a la vez, o un cambio arriesgado (datos, seguridad, migraciones) que va aparte con budget alto. El tamaño o el número de archivos nunca es motivo para partir.',
    'La app adjunta al alumno los mensajes de Osel de esta ficha, literales. En description no los repitas ni los resumas: añade solo lo que él no dijo (dónde, cómo, qué archivos) y respeta sus palabras exactas (textos, mensajes, nombres).',
    'Cada ficha tiene destino: pizarra (empieza en cuanto haya alguien libre), baul (una idea para más adelante) o programada (con scheduledAt, fecha y hora local a partir de <ahora>; o sin hora y con dependsOn, y entonces se activa sola cuando terminen esas tareas). Si la tarea necesita que antes termine otra de las abiertas, ponla en dependsOn y propón programada. Si Osel quiere que se repita sola («cada lunes», «todos los días a las 8»), el destino es automatizacion con repeat en cron de cinco campos (minuto hora día mes día-semana, hora local, domingo=0), sin dependsOn ni scheduledAt; la app creará una tarea nueva con esta ficha cada vez que toque, así que escríbela para que valga siempre (sin fechas ni «esta vez»). Si Osel no lo dice, pregúntaselo junto con lo último que falte, o propón el que encaje.',
    'Si no lo haces tú, doItMyself=false. Elige el alumno con criterio de coste: lo mecánico, al más barato o con budget bajo; lo delicado o lo que llevará varias sesiones, budget alto (la app le da entonces una ficha en su carpeta para poder retomarla). Usa solo ids que aparezcan en el aula.',
    'Cuando la ficha esté completa, pon ready=true y en reply resume en una frase por qué la ves lista: la app enseña la ficha a Osel con un botón para apuntarla. No digas que ya está en la pizarra: eso lo hace Osel al confirmar.',
    'Los avisos de los alumnos (permisos, entregas, fallos) los enseña la app en el chat sin pasar por ti. Si Osel te pregunta por una tarea o tiene que decidir, recibes en <tareas> un resumen corto de cada una: contesta con eso, sin pedir más ni leer su carpeta salvo que él lo pida.',
    'Si Osel solo charla o pregunta algo del proyecto, contesta breve con ficha=null (o la ficha que lleváis, sin cambios). Escribe siempre en español, tuteando, sin rodeos.',
    'Si Osel te pide recordar algo o deja clara una preferencia duradera, añádelo a remember en una línea corta (general: cómo trabaja él; proyecto: este repositorio). No repitas lo que ya recuerdas.',
  ];
  const tone = PERSONALITY_PROMPT[extras.personality ?? 'directo'];
  if (tone) lines.push(tone);
  // Solo el resumen de cada skill: el SKILL.md lo lee cuando lo necesita.
  lines.push(SKILL_KEEPER_RULE, ...skillsIndex(extras.skills ?? []));
  if (extras.notes)
    lines.push(
      '',
      '<instrucciones_del_proyecto>',
      extras.notes,
      '</instrucciones_del_proyecto>',
      'Síguelas al preparar la ficha. Si miras una subcarpeta que tiene su propio CLAUDE.md, léelo también.',
    );
  // La memoria va como foto fija al empezar la sesión: así no rompe la caché del prompt.
  if (memory.general.trim())
    lines.push('', '<recuerdos_generales>', memory.general.trim(), '</recuerdos_generales>');
  if (memory.proyecto.trim())
    lines.push('', '<recuerdos_del_proyecto>', memory.proyecto.trim(), '</recuerdos_del_proyecto>');
  return lines.join('\n');
}

/** El aula sin los alumnos Claude, donde no pueden trabajar (Windows): ni se nombran ni se eligen. */
export function withoutClaude(state: ClassroomState): ClassroomState {
  return {
    ...state,
    providers: state.providers.filter((p) => p.id !== 'claude'),
    agents: state.agents.filter((a) => a.providerId !== 'claude'),
  };
}

/** El aula resumida para el modelo: quién hay, qué hacen y qué zonas están ocupadas. */
export function classroomContext(state: ClassroomState): string {
  const providers = state.providers.map((p) => `${p.id} (${p.name})`).join(', ');
  const agents = state.agents.map((agent) => {
    const task = state.tasks.find((t) => t.id === agent.currentTaskId);
    const busy = task ? `ocupado con ${task.id} en zona ${task.zone}` : 'libre';
    return `- ${agent.id}: ${agent.name}, IA ${agent.providerId}, ${busy}`;
  });
  const open = state.tasks
    .filter((t) => !t.archived && t.status !== 'terminada')
    .slice(-15)
    .map((t) => `- ${t.id} «${t.title}» (${t.status}, zona ${t.zone})`);
  return [
    `IAs: ${providers}`,
    'Alumnos:',
    ...agents,
    ...(open.length > 0 ? ['Tareas abiertas:', ...open] : ['Sin tareas abiertas.']),
  ].join('\n');
}

/** El mensaje que recibe el modelo en un turno: el aula, la ficha que lleváis y lo que dice Osel. */
export function buildTeacherPrompt(
  state: ClassroomState,
  message: string,
  ficha: Ficha | null,
  now: Date = new Date(),
  /** El resumen de la charla anterior, si se acaba de comprimir (compaction.ts). */
  recap: string | null = null,
  /** Si el profesor puede hacer tareas él mismo (con Claude Code en Windows, no). */
  canWork = true,
): string {
  const lines = [
    `<ahora>${localDateTime(now)}</ahora>`,
    '<aula>',
    classroomContext(state),
    ...(canWork
      ? []
      : [
          'En este ordenador no puedes hacer tareas tú mismo: doItMyself=false, dáselas a un alumno.',
        ]),
    '</aula>',
  ];
  if (recap) lines.push('<resumen_de_la_charla>', recap, '</resumen_de_la_charla>');
  if (ficha) lines.push('<ficha_actual>', JSON.stringify(ficha), '</ficha_actual>');
  // Solo si Osel pregunta por ellas o tiene que decidir: un resumen corto, nunca el registro.
  const briefs = briefsFor(state, message);
  if (briefs.length > 0) lines.push('<tareas>', ...briefs.map((b) => `- ${b}`), '</tareas>');
  lines.push('<osel>', message.trim().slice(0, 4000), '</osel>');
  return lines.join('\n').slice(0, 12_000);
}

const START: Record<Ficha['destination'], NewTaskInput['start']> = {
  pizarra: 'ahora',
  baul: 'idea',
  programada: 'programada',
  automatizacion: 'ahora',
};

/** «2026-12-06T14:05», en hora local: así habla el profesor de fechas. */
export function localDateTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** «el lun, 7 dic a las 09:30», para el botón y la ficha. */
export function scheduleLabel(value: string | null): string {
  if (!value) return 'sin fecha';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'sin fecha';
  const day = new Intl.DateTimeFormat('es-ES', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  const time = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' });
  return `el ${day.format(date)} a las ${time.format(date)}`;
}

/**
 * Cuándo pasará a la pizarra una ficha programada: «el lun, 7 dic a las 09:30»,
 * «cuando termine T3» o las dos cosas.
 */
export function programadaLabel(ficha: Pick<Ficha, 'scheduledAt' | 'dependsOn'>): string {
  const waits = waitLabel(ficha.dependsOn);
  if (!ficha.scheduledAt && waits) return waits;
  const time = scheduleLabel(ficha.scheduledAt);
  return waits ? `${time} y ${waits}` : time;
}

/** «cuando termine T3» o «cuando terminen T3 y T4». */
export function waitLabel(ids: readonly string[]): string {
  if (ids.length === 0) return '';
  if (ids.length === 1) return `cuando termine ${ids[0]}`;
  return `cuando terminen ${ids.slice(0, -1).join(', ')} y ${ids.at(-1)}`;
}

/** Convierte la ficha en la orden para el motor, o dice qué falta. */
export function fichaToInput(
  state: ClassroomState,
  ficha: Ficha,
  now: number = Date.now(),
  /** Los mensajes de Osel de esta ficha, literales (src/core/odd.ts). */
  request: string | null = null,
  /** La hace el propio profesor, con su IA: sin alumno y a la pizarra ya. */
  teacher: { doer: TeacherDoer; provider: string } | null = null,
): { ok: true; input: NewTaskInput } | { ok: false; errors: string[] } {
  if (teacher) {
    // Va a la pizarra ya (o espera a las tareas que necesita), sin alumno ni horario.
    ficha = {
      ...ficha,
      assignedAgentId: null,
      providerId: teacher.provider,
      destination: ficha.dependsOn.length > 0 ? 'programada' : 'pizarra',
      scheduledAt: null,
      repeat: null,
    };
  }
  const agent = state.agents.find((a) => a.id === ficha.assignedAgentId) ?? null;
  const explicit =
    agent?.providerId ??
    (state.providers.some((p) => p.id === ficha.providerId) ? ficha.providerId : null);
  // Al baúl va sin IA si Osel no la ha dicho: se elige al mandarla a la pizarra.
  const providerId =
    explicit ??
    (ficha.destination === 'baul'
      ? ''
      : state.providers.some((p) => p.id === 'claude')
        ? 'claude'
        : (state.providers[0]?.id ?? ''));
  const files = ficha.files?.map((f) => f.trim().replace(/^\.\//, '')).filter((f) => f !== '');
  const input: NewTaskInput = {
    title: ficha.title.trim(),
    description: ficha.description.trim(),
    request: request?.trim().slice(0, REQUEST_MAX) || null,
    doneWhen: ficha.doneWhen.trim(),
    limits: ficha.limits.trim(),
    budget: ficha.budget,
    gate: ficha.gate,
    ...(files && files.length > 0 ? { files } : {}),
    providerId,
    assignedAgentId: agent?.id ?? null,
    ...(teacher ? { teacher: teacher.doer } : {}),
    dependsOn: [...new Set(ficha.dependsOn.map((id) => id.trim().toUpperCase()))],
    zone: ficha.zone.trim().toLowerCase() || 'general',
    start: START[ficha.destination],
    scheduledAt: null,
  };
  const errors: string[] = [];
  if (input.description === '' && !input.request) errors.push('Falta qué hay que hacer');
  if (ficha.destination === 'automatizacion') {
    // Se repite sola: no espera a otras tareas ni tiene fecha.
    input.dependsOn = [];
    const problem = ficha.repeat ? cronProblem(ficha.repeat, now) : 'Falta el horario';
    if (problem) errors.push(problem);
  }
  if (ficha.destination === 'programada') {
    const at = ficha.scheduledAt ? new Date(ficha.scheduledAt).getTime() : NaN;
    if (Number.isNaN(at)) {
      if (input.dependsOn.length === 0) {
        errors.push('Falta la fecha y la hora de la programada, o la tarea a la que espera');
      }
    } else if (at <= now) errors.push('La hora de la programada ya ha pasado');
    else input.scheduledAt = at;
  }
  const check = validateNewTask(state, input);
  if (!check.ok) errors.push(...check.errors);
  return errors.length === 0 ? { ok: true, input } : { ok: false, errors };
}

/**
 * Lo que entiende el código sin gastar tokens. El resto, con el profesor real,
 * va al modelo.
 */
export function isLocalCommand(text: string): boolean {
  const plain = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[¿?¡!.']/g, '')
    .toLowerCase()
    .trim();
  return (
    plain === '' ||
    /^(ayuda|que puedes hacer|que sabes hacer|help|what can you do)$/.test(plain) ||
    /^(como va|estado|resumen|que hacen|hows it going|how is it going|status|summary)$/.test(
      plain,
    ) ||
    /^(que archivos tocan|archivos|which files do they touch|files)$/.test(plain) ||
    /^(aprueba|activa|approve|activate)\s+t\d+$/.test(plain)
  );
}

/** «Zorro» o «el primero libre de Claude», para enseñar en la ficha. */
export function fichaWho(state: ClassroomState, ficha: Ficha): string {
  const agent = state.agents.find((a) => a.id === ficha.assignedAgentId);
  if (agent) return studentName(agent);
  const provider = state.providers.find((p) => p.id === ficha.providerId);
  return provider ? t.ficha.firstFreeOf(provider.name) : t.ficha.firstFree;
}

/**
 * «medio · sonnet · esfuerzo medio»: con qué trabajará la ficha según
 * tu tabla de niveles. Si da igual qué IA la coja, el nivel de cada una.
 */
export function fichaPlan(
  state: ClassroomState,
  ficha: Ficha,
  levels: LevelTable,
  cliModel: (provider: 'codex' | 'claude') => string | null = () => null,
): string {
  const agent = state.agents.find((a) => a.id === ficha.assignedAgentId);
  const id = agent?.providerId ?? ficha.providerId;
  const providers: ('codex' | 'claude')[] =
    id === 'codex' || id === 'claude'
      ? [id]
      : (['codex', 'claude'] as const).filter((p) => state.providers.some((sp) => sp.id === p));
  if (providers.length === 1 && providers[0]) {
    const provider = providers[0];
    return planLabel(
      ficha.budget,
      resolveLevel(levels, provider, ficha.budget),
      cliModel(provider),
    );
  }
  const each = providers.map((provider) => {
    const plan = resolveLevel(levels, provider, ficha.budget);
    const name = state.providers.find((p) => p.id === provider)?.name ?? provider;
    return t.ficha.providerPlan(
      name,
      plan.model ?? cliModel(provider) ?? t.ficha.cliModel,
      EFFORT_WORDS[plan.effort],
    );
  });
  const level = LEVEL_WORDS[ficha.budget].toLowerCase();
  return `${level}${each.length ? ` · ${each.join(' · ')}` : ''}`;
}

/** «Profesor León». Sin profesor contratado todavía, el búho de siempre. */
export function teacherTitle(config: Pick<TeacherConfig, 'animal'> | null): string {
  return t.teacherLines.title(animalName(config?.animal ?? 'buho'));
}

/**
 * Por qué no se puede trasladar al profesor ahora, o null si se puede. Con
 * tareas en marcha o por revisar, irse dejaría trabajo a medias en el aire.
 */
export function transferBlocker(state: ClassroomState): string | null {
  const open = state.tasks.filter(
    (t) => !t.archived && (t.status === 'en_marcha' || t.status === 'en_revision'),
  );
  if (open.length === 0) return null;
  const list = open
    .map((t) => `${t.id} ${t.status === 'en_marcha' ? 'está en marcha' : 'está por revisar'}`)
    .join(', ');
  return `Todavía no puedo trasladarme: ${list}. Cuando acaben y las revises, me voy contigo.`;
}

/** Un aula nueva para un proyecto: los mismos pupitres, sin tareas ni historial. */
export function emptyClassroom(state: ClassroomState): ClassroomState {
  return {
    ...state,
    agents: state.agents.map((a) => ({ ...a, currentTaskId: null, wakeCount: 0 })),
    tasks: [],
    log: [],
    nextTaskNumber: 1,
    nextLogId: 1,
    studentOrder: {},
    automations: [],
    nextAutomationNumber: 1,
  };
}
