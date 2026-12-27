import { z } from 'zod';
import { legacyAnimal } from './avatars';
import { CheckSchema, MAX_CHECKS, PhaseSchema } from './delivery';
import { PermissionSchema } from './permissions';
import { AutomationSchema, MAX_AUTOMATIONS } from './automations';
import {
  CheckpointSchema,
  MAX_CHECKPOINTS,
  MAX_COMMENTS,
  MAX_FEEDBACK,
  ReviewCommentSchema,
  ShaSchema,
} from './review';
import { DEFAULT_POLICY, PermissionPolicySchema } from './policy';
import { t } from '../i18n';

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

export const STATUS_LABELS: Record<TaskStatus, string> = t.labels.taskStatus;

/**
 * Nivel de una tarea: lo único que elige el profesor. Tu tabla de Ajustes
 * (src/core/levels.ts) lo traduce a modelo y esfuerzo para cada IA.
 */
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

/** Un alumno: un agente de una IA concreta que trabaja con el CLI oficial de esa IA. */
export const AgentSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** El retrato del alumno (src/core/avatars.ts). Los emojis de antes se traducen. */
  animal: z.string().transform(legacyAnimal),
  color: z.string(),
  providerId: z.string(),
  currentTaskId: z.string().nullable(),
  /** Cuántas veces lo ha despertado la app. Esperar no debe sumar nada aquí. */
  wakeCount: z.number().int().min(0),
});
export type Agent = z.infer<typeof AgentSchema>;

/**
 * El pupitre del profesor: cuando una tarea no merece repartirla, la hace él
 * mismo, en su propia carpeta y rama como un alumno, y su entrega pasa por Revisar.
 */
export const TEACHER_SEAT = 'profesor';

/** Quién es el profesor que hace la tarea y con qué piensa (su IA va en providerId). */
export const TeacherDoerSchema = z.object({
  animal: z.string().max(40),
  /** «Profesor Pulpo», para los avisos y el registro. */
  name: z.string().max(60),
  model: z.string().max(80),
  effort: EffortSchema,
});
export type TeacherDoer = z.infer<typeof TeacherDoerSchema>;

export const OpinionSchema = z.object({
  sha: ShaSchema,
  provider: z.enum(['claude', 'codex']),
  text: z.string().max(8000),
  usage: UsageSchema.nullable(),
});
export type Opinion = z.infer<typeof OpinionSchema>;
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
  /** Alumno que la está haciendo o la hizo (TEACHER_SEAT si es el profesor). */
  agentId: z.string().nullable(),
  /** La hace el propio profesor, con su IA, su modelo y su esfuerzo. null: un alumno. */
  teacher: TeacherDoerSchema.nullable().default(null),
  status: TaskStatusSchema,
  dependsOn: z.array(z.string()),
  /** Zona del proyecto que toca. Dos tareas de la misma zona nunca van a la vez. */
  zone: z.string(),
  /** Archivos que ha tocado el alumno, según cuenta su CLI; al entregar, los que cambió. */
  files: z.array(z.string()),
  scheduledAt: z.number().nullable(),
  startedAt: z.number().optional(),
  lastActivityAt: z.number().optional(),
  consecutiveFailures: z.number().int().nonnegative().optional(),
  priority: z.number().int().min(-10000).max(10000).optional(),
  progress: z.number().min(0).max(100),
  branch: z.string().nullable(),
  /** Le dijiste que empezara aunque su IA esté al límite o sin sesión. Vale para una vez. */
  ignoreLimit: z.boolean().optional(),
  /** Por qué está bloqueada, en palabras para la persona. */
  waitingReason: z.string().nullable(),
  createdAt: z.number(),
  /** La segunda opinión de otra IA sobre una entrega, si la pediste. */
  opinion: OpinionSchema.optional(),
  /** El consumo de cada turno, con su hora, para los periodos de consumo (ADR 0006). */
  measurements: z
    .array(z.object({ id: z.string(), at: z.number(), agent: z.string(), usage: UsageSchema }))
    .optional(),
  /** Tokens gastados por el alumno, según su CLI. */
  usage: UsageSchema.nullable().default(null),
  /** Cambios reales en su rama al entregarla. */
  changes: z.array(FileChangeSchema).max(500).default([]),
  /** Resumen final del alumno. */
  summary: z.string().max(16_000).nullable().default(null),
  /** Modelo con el que la hizo el alumno, según su CLI. */
  model: z.string().max(80).nullable().default(null),
  /**
   * Modelo y esfuerzo que le dio tu tabla de niveles al lanzarla. Se guarda
   * para que siga igual al reanudarla aunque cambies la tabla. null: aún no arrancó.
   */
  plan: z
    .object({
      model: z.string().max(80).nullable(),
      effort: EffortSchema,
    })
    .nullable()
    .default(null),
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
  /** Al aprobarla: el commit completo en su rama y tu rama base. Integrarla va aparte. */
  approval: z.object({ commit: z.string().nullable(), base: z.string().nullable() }).optional(),
  /** En la papelera: de dónde salió, para devolverla ahí al restaurarla. */
  trashFrom: z.enum(['idea', 'en_revision']).optional(),
  /** Descartada: está en la papelera y ya no sale en la pizarra. Su carpeta y su rama siguen hasta eliminarla. */
  discarded: z.boolean().default(false),
  /** Por qué falló el último intento, si falló. */
  failure: z.string().max(2000).nullable().default(null),
  /** Cuántas veces la ha cogido un alumno: cada intento es un aviso nuevo en el chat. */
  attempts: z.number().int().min(0).default(0),
  /**
   * Puerta de decisión: el alumno propone su plan y espera a que decidas antes
   * de tocar nada. «cerrada» hasta que lo apruebas; «abierta» después.
   */
  gate: z.enum(['cerrada', 'abierta']).nullable().default(null),
  /** Lo que pediste cambiar al revisarla: el mismo alumno sigue con ello en su carpeta. */
  changesRequested: z.string().max(MAX_FEEDBACK).nullable().default(null),
  /** La automatización que la creó (src/core/automations.ts), o null. */
  automationId: z.string().max(10).nullable().default(null),
  /** Fotos de su carpeta en cada entrega, para deshacer (src/core/review.ts). */
  checkpoints: z.array(CheckpointSchema).max(MAX_CHECKPOINTS).default([]),
  /** El punto de control al que volviste, si volviste a uno. null: la carpeta es la de su última entrega. */
  restoredTo: ShaSchema.nullable().default(null),
  /** Tus comentarios en líneas del diff: viajan con «Pedir cambios». */
  reviewComments: z.array(ReviewCommentSchema).max(MAX_COMMENTS).default([]),
  /**
   * La app se cerró mientras trabajaba. «esperando»: sigue con su alumno, su
   * carpeta y su sesión, a la espera de que pulses «Reanudar». «reanudando»:
   * ya le diste a «Reanudar» y su CLI sigue la sesión donde la dejó.
   */
  interruption: z.enum(['esperando', 'reanudando']).nullable().default(null),
  /** Las pruebas que ejecutó de verdad en esta entrega y cómo salió la última vez de cada una. */
  checks: z.array(CheckSchema).max(MAX_CHECKS).default([]),
  /** En qué anda el alumno ahora (explorando, implementando, comprobando), según sus herramientas. */
  phase: PhaseSchema.nullable().default(null),
  /**
   * Lo último que se aplicó de lo que cuenta su alumno: en qué apertura de la app
   * (`run`) y con qué número. Al recargar la ventana nada se aplica dos veces.
   */
  feed: z
    .object({ run: z.string().max(40), seq: z.number().int().min(0) })
    .nullable()
    .default(null),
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
  teacherUsage: z
    .array(z.object({ id: z.string(), at: z.number(), agent: z.string(), usage: UsageSchema }))
    .optional(),
  tasks: z.array(TaskSchema).max(5000),
  log: z.array(LogEntrySchema).max(1000),
  nextTaskNumber: z.number().int().min(1),
  nextLogId: z.number().int().min(1),
  /**
   * Por cada IA, qué animales de su catálogo salen como alumnos y en qué orden:
   * el primer pupitre de esa IA lleva el primero, y así. Solo es estético.
   */
  studentOrder: z.record(z.string(), z.array(z.string().max(40)).max(30)).default({}),
  /** Fichas que se repiten según un horario (src/core/automations.ts). */
  automations: z.array(AutomationSchema).max(MAX_AUTOMATIONS).default([]),
  nextAutomationNumber: z.number().int().min(1).default(1),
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
    /** Que proponga su plan y espere a que decidas antes de tocar nada. */
    gate: z.boolean().optional(),
    /** Vacía solo en una idea: la IA se elige al mandarla a la pizarra. */
    providerId: z.string(),
    assignedAgentId: z.string().min(1).nullable(),
    /** La hace el propio profesor: ningún alumno la coge. */
    teacher: TeacherDoerSchema.nullable().optional(),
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
  })
  .refine((t) => t.start === 'idea' || t.providerId !== '', {
    message: 'Elige con qué IA se hace',
    path: ['providerId'],
  })
  .refine((t) => t.providerId !== '' || t.assignedAgentId === null, {
    message: 'Una idea sin IA no lleva alumno',
    path: ['assignedAgentId'],
  });
export type NewTaskInput = z.infer<typeof NewTaskInputSchema>;
