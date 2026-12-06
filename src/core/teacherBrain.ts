import { z } from 'zod';
import { validateNewTask } from './engine';
import { RealProviderSchema, SessionIdSchema } from './live';
import {
  BudgetSchema,
  EffortSchema,
  UsageSchema,
  type ClassroomState,
  type NewTaskInput,
} from './types';

/**
 * El Profesor Búho real. Un modelo caro (Opus, con el CLI de Claude Code y tu
 * suscripción) lee el repositorio en modo de solo lectura y conversa contigo
 * para montar la ficha de una tarea. Nunca toca la pizarra: devuelve la ficha
 * en JSON, la app la valida con Zod y solo se apunta cuando tú la confirmas.
 *
 * Para ahorrar tokens, lo que el código ya sabe hacer («¿cómo va?», «aprueba
 * T1»…) no llega al modelo, y cada ficha sigue la misma sesión del CLI, así no
 * vuelve a leer el repositorio en cada mensaje.
 */

/** La ficha que va montando el profesor. Todo lo que falta va vacío o null. */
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
  providerId: clip(30).nullable(),
  assignedAgentId: clip(60).nullable(),
});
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
  required: ['reply', 'ficha', 'ready'],
  properties: {
    reply: { type: 'string', description: 'Tu mensaje para Osel, en español y markdown breve.' },
    ready: {
      type: 'boolean',
      description: 'true solo cuando la ficha está completa y quieres que Osel la confirme.',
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
            'providerId',
            'assignedAgentId',
          ],
          properties: {
            title: { type: 'string' },
            description: { type: 'string' },
            doneWhen: { type: 'string' },
            zone: { type: 'string' },
            files: { anyOf: [{ type: 'null' }, { type: 'array', items: { type: 'string' } }] },
            limits: { type: 'string' },
            budget: { type: 'string', enum: ['bajo', 'medio', 'alto'] },
            providerId: { anyOf: [{ type: 'null' }, { type: 'string' }] },
            assignedAgentId: { anyOf: [{ type: 'null' }, { type: 'string' }] },
          },
        },
      ],
    },
  },
} as const;

/** Con qué agente piensa el profesor. Se cambia cuando quieras desde el chat. */
export const TeacherConfigSchema = z.object({
  /** El animal que has contratado como profesor (nunca uno de los alumnos). */
  animal: z.string().min(1).max(8),
  name: z
    .string()
    .trim()
    .min(2)
    .max(30)
    .regex(/^[\p{L} .-]+$/u),
  provider: RealProviderSchema,
  model: z.string().regex(/^[\w.:/[\]-]{1,80}$/, 'Nombre de modelo no válido'),
  effort: EffortSchema,
});
export type TeacherConfig = z.infer<typeof TeacherConfigSchema>;

/** El planificador es el modelo caro; los alumnos ejecutan con los baratos. */
export const DEFAULT_TEACHER: TeacherConfig = {
  animal: '🦉',
  name: 'Búho',
  provider: 'claude',
  model: 'opus',
  effort: 'media',
};

/**
 * Los animales que puedes contratar como profesor. Al contratar se quitan los
 * que ya son alumnos: profesor y alumnos nunca se confunden.
 */
export const TEACHER_ANIMALS: readonly { animal: string; name: string }[] = [
  { animal: '🦉', name: 'Búho' },
  { animal: '🦁', name: 'León' },
  { animal: '🐻', name: 'Oso' },
  { animal: '🦅', name: 'Águila' },
  { animal: '🐘', name: 'Elefante' },
  { animal: '🦒', name: 'Jirafa' },
  { animal: '🐙', name: 'Pulpo' },
  { animal: '🦔', name: 'Erizo' },
  { animal: '🐺', name: 'Lobo' },
  { animal: '🦝', name: 'Mapache' },
];

/** Los que se pueden contratar en esta aula: ninguno que ya sea alumno. */
export function hireableAnimals(state: ClassroomState) {
  const taken = new Set(state.agents.map((a) => a.animal));
  return TEACHER_ANIMALS.filter((t) => !taken.has(t.animal));
}

/** Sugerencias para el selector de modelo. Se puede escribir cualquier otro. */
export const TEACHER_MODELS: Record<TeacherConfig['provider'], string[]> = {
  claude: ['opus', 'sonnet', 'haiku', 'fable'],
  codex: [],
};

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
});
export type TeacherResult = z.infer<typeof TeacherResultSchema>;

/** Lo que está mirando mientras piensa, para enseñarlo en el chat. */
export const TeacherActivitySchema = z.object({ text: z.string().max(300) });
export type TeacherActivity = z.infer<typeof TeacherActivitySchema>;

/** Las instrucciones fijas del profesor. Cortas: se pagan en cada sesión. */
export function teacherSystemPrompt(name: string): string {
  return [
    `Eres el Profesor ${name} de Chalkteacher, una escuela donde alumnos de IA (Claude Code, Codex…) hacen tareas de programación en el repositorio de Osel, que es el director y te ha contratado.`,
    'Tu trabajo: conversar con Osel para preparar la ficha de UNA tarea autocontenida que un alumno pueda hacer sin preguntar. Tú no programas ni repartes: la app reparte con código.',
    'Estás en la raíz del repositorio con herramientas de solo lectura (Read, Glob, Grep). Úsalas con cabeza: mira solo lo necesario para concretar archivos, zona y criterio, sin recorrer todo el proyecto. Lo que ya leíste en esta sesión no lo vuelvas a leer.',
    'Una ficha completa tiene: title (corto), description (qué cambiar, dónde y cómo; que el alumno no tenga que explorar), doneWhen (comprobable: pruebas, comportamiento), zone (una palabra: la carpeta o módulo; dos tareas de la misma zona no van a la vez), files (rutas relativas reales que puede tocar, o null si son las que hagan falta), limits (lo que no debe hacer), budget (bajo/medio/alto: el esfuerzo del alumno), providerId y assignedAgentId (de la lista del aula, o null si da igual).',
    'Propón tú lo razonable a partir del código y pregunta solo lo que no puedas deducir, de una o dos cosas por mensaje. Si la tarea es diminuta, dilo: quizá no merece un alumno. Si es enorme, propón partirla y prepara la primera.',
    'Elige el alumno con criterio de coste: lo mecánico o pequeño, al más barato o con budget bajo; lo delicado, budget alto. Usa solo ids que aparezcan en el aula.',
    'Cuando la ficha esté completa, pon ready=true y en reply resume en una frase por qué la ves lista: la app enseña la ficha a Osel con un botón para apuntarla. No digas que ya está en la pizarra: eso lo hace Osel al confirmar.',
    'Si Osel solo charla o pregunta algo del proyecto, contesta breve con ficha=null (o la ficha que lleváis, sin cambios). Escribe siempre en español, tuteando, sin rodeos.',
  ].join('\n');
}

/** El aula resumida para el modelo: quién hay, qué hacen y qué zonas están ocupadas. */
export function classroomContext(state: ClassroomState): string {
  const providers = state.providers.map((p) => `${p.id} (${p.name})`).join(', ');
  const agents = state.agents.map((agent) => {
    const task = state.tasks.find((t) => t.id === agent.currentTaskId);
    const busy = task ? `ocupado con ${task.id} en zona ${task.zone}` : 'libre';
    return `- ${agent.id}: ${agent.animal} ${agent.name}, IA ${agent.providerId}, ${agent.real ? 'real' : 'simulado'}, ${busy}`;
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
): string {
  const lines = ['<aula>', classroomContext(state), '</aula>'];
  if (ficha) lines.push('<ficha_actual>', JSON.stringify(ficha), '</ficha_actual>');
  lines.push('<osel>', message.trim().slice(0, 4000), '</osel>');
  return lines.join('\n').slice(0, 12_000);
}

/** Convierte la ficha en la orden para el motor, o dice qué falta. */
export function fichaToInput(
  state: ClassroomState,
  ficha: Ficha,
): { ok: true; input: NewTaskInput } | { ok: false; errors: string[] } {
  const agent = state.agents.find((a) => a.id === ficha.assignedAgentId) ?? null;
  const providerId =
    agent?.providerId ??
    (state.providers.some((p) => p.id === ficha.providerId) ? ficha.providerId : null) ??
    (state.providers.some((p) => p.id === 'claude') ? 'claude' : (state.providers[0]?.id ?? ''));
  const files = ficha.files?.map((f) => f.trim().replace(/^\.\//, '')).filter((f) => f !== '');
  const input: NewTaskInput = {
    title: ficha.title.trim(),
    description: ficha.description.trim(),
    doneWhen: ficha.doneWhen.trim(),
    limits: ficha.limits.trim(),
    budget: ficha.budget,
    ...(files && files.length > 0 ? { files } : {}),
    providerId,
    assignedAgentId: agent?.id ?? null,
    dependsOn: [],
    zone: ficha.zone.trim().toLowerCase() || 'general',
    start: 'ahora',
    scheduledAt: null,
  };
  const errors: string[] = [];
  if (input.description === '') errors.push('Falta qué hay que hacer');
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
    .replace(/[¿?¡!.]/g, '')
    .toLowerCase()
    .trim();
  return (
    plain === '' ||
    /^(ayuda|que puedes hacer|que sabes hacer)$/.test(plain) ||
    /^(como va|estado|resumen|que hacen)$/.test(plain) ||
    /^(que archivos tocan|archivos)$/.test(plain) ||
    /^(aprueba|activa)\s+t\d+$/.test(plain)
  );
}

/** «🦊 Zorro» o «el primero libre de Claude», para enseñar en la ficha. */
export function fichaWho(state: ClassroomState, ficha: Ficha): string {
  const agent = state.agents.find((a) => a.id === ficha.assignedAgentId);
  if (agent) return `${agent.animal} ${agent.name}`;
  const provider = state.providers.find((p) => p.id === ficha.providerId);
  return provider ? `el primero libre de ${provider.name}` : 'el primero libre';
}

/** «Profesor León». Sin profesor contratado (la demo), el búho de siempre. */
export function teacherTitle(config: Pick<TeacherConfig, 'name'> | null): string {
  return `Profesor ${config?.name ?? 'Búho'}`;
}
