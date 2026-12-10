import { z } from 'zod';
import { legacyAnimal } from './avatars';
import { CheckSchema, MAX_CHECKS, PhaseSchema } from './delivery';
import { PermissionSchema } from './permissions';
import { DEFAULT_POLICY, PermissionPolicySchema } from './policy';

/**
 * Tipos del aula. Cada tipo nace de un esquema de Zod, así el mismo código
 * sirve para que TypeScript compruebe en compilación y para validar en tiempo
 * de ejecución lo que llega desde fuera (formularios hoy, agentes mañana).
 */

export const TASK_STATUSES = [
  'idea',
  'programada',
  'lista',
  'en_marcha',
  'bloqueada',
  'en_revision',
  'terminada',
] as const;

export const TaskStatusSchema = z.enum(TASK_STATUSES);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const STATUS_LABELS: Record<TaskStatus, string> = {
  idea: 'Idea',
  programada: 'Programada',
  lista: 'Lista',
  en_marcha: 'En marcha',
  bloqueada: 'Bloqueada',
  en_revision: 'En revisión',
  terminada: 'Terminada',
};

/** Cuánto esfuerzo pone el alumno en una tarea («poco», «normal», «mucho»). Con un alumno real es el esfuerzo de su CLI. */
export const BudgetSchema = z.enum(['bajo', 'medio', 'alto']);
export type Budget = z.infer<typeof BudgetSchema>;

export const EffortSchema = z.enum(['baja', 'media', 'alta']);
export type Effort = z.infer<typeof EffortSchema>;

/** Tokens que ha gastado un alumno real en una tarea, según su propio CLI. */
export const UsageSchema = z.object({
  inputTokens: z.number().int().min(0),
  cachedTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  /** Coste estimado que da el CLI de Claude. Con suscripción es orientativo. */
  costUsd: z.number().min(0).nullable(),
});
export type Usage = z.infer<typeof UsageSchema>;

/** Un archivo cambiado de verdad en la rama de una tarea, con líneas añadidas y quitadas. */
export const FileChangeSchema = z.object({
  path: z.string().min(1).max(500),
  added: z.number().int().min(0),
  removed: z.number().int().min(0),
});
export type FileChange = z.infer<typeof FileChangeSchema>;

/** Una IA (Claude, Codex, OpenCode…). Cada una tiene su sección en la pizarra. */
export const ProviderSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,30}$/),
  name: z.string().min(1).max(30),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
});
export type Provider = z.infer<typeof ProviderSchema>;

/** Un alumno: un agente de una IA concreta, simulado o real (su CLI oficial). */
export const AgentSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** El retrato del alumno (src/core/avatars.ts). Los emojis de antes se traducen. */
  animal: z.string().transform(legacyAnimal),
  color: z.string(),
  providerId: z.string(),
  model: z.string(),
  effort: EffortSchema,
  /** Puntos de progreso que avanza en cada tic. Solo existe en los agentes falsos. */
  speed: z.number().int().min(1).max(100),
  currentTaskId: z.string().nullable(),
  /** Cuántas veces lo ha despertado la app. Esperar no debe sumar nada aquí. */
  wakeCount: z.number().int().min(0),
  /** Si es real, sus tareas las hace el CLI de su IA en tu repositorio. */
  real: z.boolean().default(false),
});
export type Agent = z.infer<typeof AgentSchema>;

export const TaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  /** Qué hay que hacer, en palabras de la persona. Se construye hablando con el profesor. */
  description: z.string(),
  /**
   * Tus mensajes al profesor mientras preparabais la ficha, literales y sin
   * resumir. Van tal cual en el encargo del alumno. null: sin chat (formulario).
   */
  request: z.string().max(4000).nullable().default(null),
  /** Cómo sabremos que está terminada. */
  doneWhen: z.string(),
  /** Lo que el alumno no debe hacer. */
  limits: z.string(),
  budget: BudgetSchema,
  providerId: z.string(),
  /** Alumno elegido por el profesor. Si es null, la coge el primero libre de su IA. */
  assignedAgentId: z.string().nullable(),
  /** Alumno que la está haciendo o la hizo. */
  agentId: z.string().nullable(),
  status: TaskStatusSchema,
  dependsOn: z.array(z.string()),
  /** Zona del proyecto que toca. Dos tareas de la misma zona nunca van a la vez. */
  zone: z.string(),
  /** Archivos del proyecto que va a tocar. En la maqueta son inventados. */
  files: z.array(z.string()),
  scheduledAt: z.number().nullable(),
  progress: z.number().min(0).max(100),
  branch: z.string().nullable(),
  /** Por qué está bloqueada, en palabras para la persona. */
  waitingReason: z.string().nullable(),
  createdAt: z.number(),
  /** La hizo (o la está haciendo) un alumno real. */
  real: z.boolean().default(false),
  /** Tokens gastados, si la hizo un alumno real. */
  usage: UsageSchema.nullable().default(null),
  /** Cambios reales en su rama al entregarla. */
  changes: z.array(FileChangeSchema).max(500).default([]),
  /** Resumen final del alumno real. */
  summary: z.string().max(16_000).nullable().default(null),
  /** Modelo con el que la hizo el alumno real, según su CLI. */
  model: z.string().max(80).nullable().default(null),
  /** Terminada y quitada de la pizarra; se guarda en el historial. */
  archived: z.boolean().default(false),
  /** Sesión del CLI en la que trabajó, para seguirla tras un permiso. */
  sessionId: z.string().max(80).nullable().default(null),
  /** Permiso que pidió al pararse: pendiente de tu respuesta, o aprobado y siguiendo. */
  permission: PermissionSchema.nullable().default(null),
  /** Tokens de los turnos anteriores, cuando sigue tras un permiso. */
  usageBefore: UsageSchema.nullable().default(null),
  /** Cuántas veces ha seguido su sesión tras un permiso: cada una relanza su CLI. */
  resumes: z.number().int().min(0).default(0),
  /** Lo que le denegaste, dicho en claro. Si se paró por ello, no ha terminado. */
  denied: z.string().max(300).nullable().default(null),
  /** Descartada: se borró su carpeta y su rama, y ya no sale en la pizarra. */
  discarded: z.boolean().default(false),
  /** Por qué falló el último intento, si falló. */
  failure: z.string().max(2000).nullable().default(null),
  /** Cuántas veces la ha cogido un alumno: cada intento es un aviso nuevo en el chat. */
  attempts: z.number().int().min(0).default(0),
  /** Lo que pediste cambiar al revisarla: el mismo alumno sigue con ello en su carpeta. */
  changesRequested: z.string().max(2000).nullable().default(null),
  /**
   * La app se cerró mientras trabajaba. «esperando»: sigue con su alumno, su
   * carpeta y su sesión, a la espera de que pulses «Reanudar». «reanudando»:
   * ya le diste a «Reanudar» y su CLI sigue la sesión donde la dejó.
   */
  interruption: z.enum(['esperando', 'reanudando']).nullable().default(null),
  /** Las pruebas que ejecutó de verdad en esta entrega y cómo salió la última vez de cada una. */
  checks: z.array(CheckSchema).max(MAX_CHECKS).default([]),
  /** En qué anda el alumno real ahora (explorando, implementando, comprobando), según sus herramientas. */
  phase: PhaseSchema.nullable().default(null),
});
export type Task = z.infer<typeof TaskSchema>;

export const LogKindSchema = z.enum(['info', 'asignacion', 'espera', 'revision', 'fin']);
export type LogKind = z.infer<typeof LogKindSchema>;

export const LogEntrySchema = z.object({
  id: z.number().int(),
  at: z.number(),
  kind: LogKindSchema,
  text: z.string().max(2000),
});
export type LogEntry = z.infer<typeof LogEntrySchema>;

/**
 * El estado entero del aula. El esquema valida lo que se guarda y lo que se
 * lee de SQLite, y lo que cruza entre la ventana y el proceso principal.
 */
export const ClassroomStateSchema = z.object({
  providers: z.array(ProviderSchema).max(50),
  /** El orden de este array es el orden de los pupitres. Nunca se reordena. */
  agents: z.array(AgentSchema).max(200),
  tasks: z.array(TaskSchema).max(5000),
  log: z.array(LogEntrySchema).max(1000),
  nextTaskNumber: z.number().int().min(1),
  nextLogId: z.number().int().min(1),
  /**
   * Por cada IA, qué animales de su catálogo salen como alumnos y en qué orden:
   * el primer pupitre de esa IA lleva el primero, y así. Solo es estético.
   */
  studentOrder: z.record(z.string(), z.array(z.string().max(40)).max(30)).default({}),
  /** Cuánto preguntan los alumnos y tus reglas (src/core/policy.ts). */
  permissions: PermissionPolicySchema.default(DEFAULT_POLICY),
});
export type ClassroomState = z.infer<typeof ClassroomStateSchema>;

/**
 * Datos de una tarea nueva tal como llegan del formulario del profesor.
 * Se validan antes de tocar el estado.
 */
export const NewTaskInputSchema = z
  .object({
    title: z.string().trim().min(3, 'El título necesita al menos 3 letras').max(120),
    description: z.string().trim().max(2000).optional(),
    /** Tus palabras literales al profesor (src/core/odd.ts). */
    request: z.string().trim().max(4000).nullable().optional(),
    doneWhen: z.string().trim().max(500).optional(),
    limits: z.string().trim().max(500).optional(),
    budget: BudgetSchema.optional(),
    providerId: z.string().min(1),
    assignedAgentId: z.string().min(1).nullable(),
    dependsOn: z.array(z.string()).max(10),
    zone: z.string().trim().min(1, 'Indica la zona del proyecto').max(60),
    files: z
      .array(z.string().regex(/^[\w./-]{1,120}$/, 'Ruta de archivo no válida'))
      .max(20)
      .optional(),
    start: z.enum(['idea', 'ahora', 'programada']),
    scheduledAt: z.number().nullable(),
  })
  // Una programada pasa a la pizarra a su hora, al terminar las tareas a las que espera, o las dos.
  .refine((t) => t.start !== 'programada' || t.scheduledAt !== null || t.dependsOn.length > 0, {
    message: 'Una tarea programada necesita hora o una tarea a la que esperar',
    path: ['scheduledAt'],
  });
export type NewTaskInput = z.infer<typeof NewTaskInputSchema>;

export const NewProviderInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'El nombre necesita al menos 2 letras')
    .max(30)
    .regex(/^[\p{L}\p{N} .-]+$/u, 'Solo letras, números, espacios, puntos y guiones'),
});
