import { z } from 'zod';
import {
  EffortSchema,
  FileChangeSchema,
  UsageSchema,
  type Agent,
  type Effort,
  type Task,
  type Usage,
} from './types';
import { ProviderLimitsSchema } from './limits';
import { MAX_FEEDBACK, SnapshotSchema } from './review';
import { EFFORT_WORDS, LevelPlanSchema, ModelNameSchema } from './levels';
import { isLongTask, notesPath, quoted, TESTS_RULE_FALLBACK } from './odd';
import {
  GATE_RULES,
  LIVE_PERMISSION_RULES,
  PERMISSION_RULES,
  PermissionRequestSchema,
} from './permissions';
import { t } from '../i18n';

/**
 * Lo que cruza entre la ventana y el proceso principal cuando trabaja un
 * alumno real. El proceso principal lanza el CLI oficial (Codex o Claude Code),
 * lee sus eventos y los traduce a estos, que son los mismos para las dos IAs.
 */

/** Las IAs que ya pueden tener alumnos reales. */
export const REAL_PROVIDERS = ['codex', 'claude'] as const;
export const RealProviderSchema = z.enum(REAL_PROVIDERS);
export type RealProvider = z.infer<typeof RealProviderSchema>;

export function isRealProvider(id: string): id is RealProvider {
  return (REAL_PROVIDERS as readonly string[]).includes(id);
}

export const ToolKindSchema = z.enum(['Leer', 'Editar', 'Terminal', 'Buscar', 'Otra']);
export type ToolKind = z.infer<typeof ToolKindSchema>;

export const LiveEventSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('mensaje'), text: z.string().max(20_000) }),
  z.object({
    kind: z.literal('herramienta'),
    tool: ToolKindSchema,
    target: z.string().max(500),
    detail: z.string().max(200),
  }),
  /**
   * Cómo salió una orden de terminal, cuando el CLI lo cuenta aparte (Claude
   * Code, al devolver la herramienta). Codex lo dice en la propia herramienta.
   */
  z.object({ kind: z.literal('resultado'), command: z.string().max(500), ok: z.boolean() }),
  /** Tokens gastados hasta ahora en la tarea (total, no la diferencia). */
  z.object({ kind: z.literal('uso'), usage: UsageSchema }),
  /** Un problema de verdad: sale en rojo. */
  z.object({ kind: z.literal('aviso'), text: z.string().max(2000) }),
  /** Lo que el CLI cuenta de paso y no es un fallo (avisos de arranque, reintentos): en gris y plegado. */
  z.object({ kind: z.literal('nota'), text: z.string().max(2000) }),
  /** El modelo con el que trabaja el CLI en esta tarea (p. ej. gpt-6.2-sol o claude-opus-5-5). */
  z.object({ kind: z.literal('modelo'), model: z.string().min(1).max(80) }),
  /** Modelo y esfuerzo con los que se lanzó, según tu tabla de niveles. */
  z.object({ kind: z.literal('nivel'), plan: LevelPlanSchema }),
  /**
   * La sesión del CLI, en cuanto empieza. Se guarda ya en la tarea: si la app se
   * cierra a mitad, al volver se puede reanudar esa misma sesión.
   */
  z.object({ kind: z.literal('sesion'), sessionId: z.string().regex(/^[\w-]{8,80}$/) }),
  /**
   * Cuánto llevas de tus límites de 5 horas y semanal, según el propio CLI.
   * Se queda en el proceso principal: no va a la tarea, va a la barra de límites.
   */
  z.object({ kind: z.literal('cuota'), limits: ProviderLimitsSchema }),
]);
export type LiveEvent = z.infer<typeof LiveEventSchema>;

/** Id de sesión de un CLI (Claude Code y Codex usan UUID). */
export const SessionIdSchema = z.string().regex(/^[\w-]{8,80}$/);

export const RunResultSchema = z.object({
  ok: z.boolean(),
  summary: z.string().max(16_000).nullable(),
  error: z.string().max(2000).nullable(),
  usage: UsageSchema.nullable(),
  files: z.array(FileChangeSchema).max(500),
  /** Sesión del CLI, para seguirla si se le da un permiso. */
  sessionId: SessionIdSchema.nullable().default(null),
  /** Lo que pidió al pararse, si se paró a pedir permiso. */
  permission: PermissionRequestSchema.nullable().default(null),
  /** La foto de su carpeta al acabar el turno, para poder volver a ella. */
  snapshot: SnapshotSchema.nullable().optional(),
});
export type RunResult = z.infer<typeof RunResultSchema>;

export const TaskIdSchema = z.string().regex(/^T\d{1,6}$/);

/** Rama de una tarea: la crea el motor como tarea/t3-titulo-corto. */
export const BranchSchema = z.string().regex(/^tarea\/t\d{1,6}(-[a-z0-9]+)*-?$/);

export const StartAgentRequestSchema = z.object({
  taskId: TaskIdSchema,
  providerId: RealProviderSchema,
  branch: BranchSchema,
  prompt: z.string().min(1).max(8000),
  effort: EffortSchema,
  /** Modelo que le toca por su nivel (tu tabla de Ajustes). null: el de tu CLI. */
  model: ModelNameSchema.nullable().default(null),
  /**
   * Tokens (sin contar los de caché) que puede gastar en este turno antes de
   * pararse a pedir permiso para seguir. null: sin tope.
   */
  tokenLimit: z.number().int().positive().nullable().default(null),
  /** Puerta de decisión cerrada: si termina con «PLAN LISTO», se para a que decidas. */
  gate: z.boolean().default(false),
  /** La hace el profesor: puede crear, cambiar y borrar skills del proyecto. */
  teacher: z.boolean().default(false),
  /**
   * Ramas de las tareas de las que depende, ya aprobadas. Si la tarea empieza
   * de cero, su rama sale de tu HEAD con estas juntadas: así arranca con el
   * cambio del que depende aunque aún no lo hayas fusionado.
   */
  baseBranches: z.array(BranchSchema).max(10).default([]),
  /**
   * La ficha inicial de una tarea larga (src/core/odd.ts). La app la deja en
   * su carpeta si aún no existe. null: tarea corta, sin ficha.
   */
  notes: z.string().max(12_000).nullable().default(null),
  /**
   * Seguir una sesión anterior en vez de empezar de cero: con un permiso ya
   * concedido, o con los cambios que pediste al revisar (entonces no hay permiso).
   */
  resume: z
    .object({
      sessionId: SessionIdSchema,
      permission: PermissionRequestSchema.nullable(),
      /** Si en vez de aprobar le diste otra instrucción: no se ejecuta nada y se le dice esto. */
      instruction: z.string().max(500).nullable().default(null),
      /** Lo que pediste cambiar al revisar su entrega. */
      feedback: z.string().max(MAX_FEEDBACK).nullable().default(null),
      /** La app se cerró mientras trabajaba: sigue su sesión donde la dejó. */
      restart: z.boolean().default(false),
    })
    .nullable()
    .default(null),
});
export type StartAgentRequest = z.infer<typeof StartAgentRequestSchema>;

/**
 * Lo que cuentan los alumnos llega a la ventana numerado y en lotes. Cada
 * elemento lleva su número (`seq`), que solo crece mientras la app sigue
 * abierta; `run` cambia cada vez que se abre la app. Con los dos, la ventana
 * sabe qué ya ha aplicado y nunca aplica nada dos veces.
 */
const FeedSeqSchema = z.number().int().positive();
export const FeedItemSchema = z.discriminatedUnion('type', [
  z.object({
    seq: FeedSeqSchema,
    taskId: TaskIdSchema,
    type: z.literal('evento'),
    event: LiveEventSchema,
  }),
  z.object({
    seq: FeedSeqSchema,
    taskId: TaskIdSchema,
    type: z.literal('fin'),
    result: RunResultSchema,
  }),
  z.object({
    seq: FeedSeqSchema,
    taskId: TaskIdSchema,
    type: z.literal('permiso'),
    request: PermissionRequestSchema,
  }),
]);
export type FeedItem = z.infer<typeof FeedItemSchema>;
export const FeedRunSchema = z.string().regex(/^[\w-]{1,40}$/);
/** Un lote: varios elementos seguidos, en orden. Cada uno se valida por separado. */
export const FeedBatchSchema = z.object({
  run: FeedRunSchema,
  items: z.array(z.unknown()).max(10_000),
});
export interface FeedBatch {
  run: string;
  items: FeedItem[];
}
/** Lo que la ventana pide al (re)cargarse: qué tareas siguen en marcha y lo último de cada una. */
export const FeedSnapshotSchema = FeedBatchSchema.extend({
  running: z.array(TaskIdSchema).max(100),
});
export interface FeedSnapshot extends FeedBatch {
  running: string[];
}

/** Valida cada elemento de un lote; uno roto no tira los demás. */
export function feedItems(raw: unknown[]): FeedItem[] {
  const items: FeedItem[] = [];
  for (const item of raw) {
    const parsed = FeedItemSchema.safeParse(item);
    if (parsed.success) items.push(parsed.data);
  }
  return items;
}

export const CliInfoSchema = z.object({
  version: z.string().max(40).nullable(),
  /** Modelo de tu configuración del CLI. null: el que el CLI use por defecto. */
  model: z.string().max(80).nullable().default(null),
  /** Si tiene la sesión iniciada, según el propio CLI. null: no se sabe, y no se avisa. */
  signedIn: z.boolean().nullable().default(null),
});
/**
 * El sandbox de los alumnos Claude: listo, sin instalar (en Linux, bubblewrap y
 * socat) o instalado pero el sistema no lo deja arrancar (AppArmor). En Windows
 * Claude Code no tiene: solo trabajan los alumnos Codex, con el suyo, que hay que
 * preparar una vez (`windows-setup` hasta entonces).
 */
export const SandboxStateSchema = z.enum(['ok', 'missing', 'blocked', 'windows', 'windows-setup']);
export type SandboxState = z.infer<typeof SandboxStateSchema>;

/** Cómo fue preparar el sandbox de Codex en Windows. */
export const SandboxSetupSchema = z.object({ ok: z.boolean(), output: z.string().max(4000) });
export type SandboxSetup = z.infer<typeof SandboxSetupSchema>;

/** Si los alumnos de esa IA pueden trabajar con el sandbox como está. */
export function sandboxAllows(sandbox: SandboxState, provider: RealProvider): boolean {
  return provider === 'claude' ? sandbox === 'ok' : sandbox !== 'windows-setup';
}

export const CliStatusSchema = z.object({
  codex: CliInfoSchema,
  claude: CliInfoSchema,
  sandbox: SandboxStateSchema.optional(),
});
export type CliStatus = z.infer<typeof CliStatusSchema>;

/** Con qué orden se inicia sesión en cada CLI, para copiarla en tu terminal. */
export const SIGN_IN_COMMAND: Record<RealProvider, string> = {
  codex: 'codex login',
  claude: 'claude auth login',
};

/** Con qué orden se instala lo que pide el sandbox en Debian y Ubuntu. */
export const SANDBOX_INSTALL = 'sudo apt install bubblewrap socat';
/** La guía de Claude Code para dejar que bubblewrap arranque con AppArmor. */
export const SANDBOX_GUIDE = 'https://code.claude.com/docs/en/sandbox-troubleshooting';

/** Qué le pasa al sandbox de los alumnos Claude, si hay Claude Code y algo falla. */
export function sandboxProblem(clis: CliStatus | null): Exclude<SandboxState, 'ok'> | null {
  if (clis?.sandbox === 'windows-setup') return clis.codex.version ? 'windows-setup' : 'windows';
  if (!clis?.sandbox || clis.sandbox === 'ok') return null;
  if (clis.sandbox !== 'windows' && !clis.claude.version) return null;
  return clis.sandbox;
}

/** Si esto es Windows, según el sandbox de los alumnos. */
export function onWindows(clis: CliStatus | null): boolean {
  return clis?.sandbox === 'windows' || clis?.sandbox === 'windows-setup';
}

/** Si es para avisar en la barra: en Windows, que Claude no tenga alumnos ya se sabe. */
export function sandboxWarning(clis: CliStatus | null): ReturnType<typeof sandboxProblem> {
  const problem = sandboxProblem(clis);
  return problem === 'windows' && clis?.codex.version ? null : problem;
}

/** Los CLI que están instalados pero dicen que no tienen sesión. */
export function signedOutClis(clis: CliStatus | null): RealProvider[] {
  return REAL_PROVIDERS.filter((id) => clis?.[id].version && clis[id].signedIn === false);
}

export const ConfirmMessageSchema = z.string().min(1).max(200);

/**
 * El encargo que recibe el alumno real. Corto y concreto: cada palabra de más
 * se paga en tokens, y lo que no está aquí lo tiene que descubrir él.
 */
export function buildPrompt(task: Task): string {
  const lines = [`Tarea ${task.id}: ${task.title}`];
  // Tus palabras tal cual: el profesor no las resume, así nada exacto se pierde.
  if (task.request) {
    lines.push('', 'Lo que pidió la persona, literal:', quoted(task.request));
  }
  if (task.description) lines.push('', task.description);
  if (task.doneWhen) lines.push('', `Está terminada cuando: ${task.doneWhen}`);
  if (task.limits) lines.push('', `Límites: ${task.limits}`);
  // Sin sesión que seguir, lo que pediste al revisar va en el propio encargo.
  if (task.changesRequested) {
    lines.push(
      '',
      'Ya entregaste esta tarea y la persona pide cambios. Lo que hiciste sigue en esta carpeta.',
      `Cambios pedidos: ${task.changesRequested}`,
    );
  }
  lines.push(
    '',
    'Reglas:',
    '- Trabaja solo dentro de esta carpeta. Ya estás en la rama de la tarea.',
    '- No hagas commit, push ni cambies de rama: la persona revisa y confirma.',
    // La app la cambia por «prueba primero» si ve cómo se ejecutan las pruebas.
    TESTS_RULE_FALLBACK,
    ...(isLongTask(task)
      ? [
          `- Tarea larga: tu ficha está en ${notesPath(task.id)}. Léela al empezar o al retomar, y al cerrar cada paso apunta en ella qué hiciste y qué falta. No la borres; la app no la sube a la rama.`,
        ]
      : []),
    ...(task.providerId === 'claude' ? LIVE_PERMISSION_RULES : PERMISSION_RULES),
    ...(task.teacher
      ? [
          '- Eres el profesor: puedes crear, cambiar y borrar skills del proyecto en .claude/skills/<nombre>/SKILL.md (cabecera YAML con name y description). El resto de .claude/ sigue prohibido.',
        ]
      : []),
    ...(task.gate === 'cerrada' ? GATE_RULES : []),
    '- Al acabar, resume en dos o tres frases qué has cambiado y por qué.',
  );
  return lines.join('\n').slice(0, 8000);
}

export const NO_USAGE: Usage = { inputTokens: 0, cachedTokens: 0, outputTokens: 0, costUsd: null };

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    cachedTokens: a.cachedTokens + b.cachedTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    costUsd: a.costUsd === null && b.costUsd === null ? null : (a.costUsd ?? 0) + (b.costUsd ?? 0),
  };
}

/**
 * Tokens que puede gastar una tarea en cada turno según el presupuesto que le
 * diste («poco», «normal», «mucho»), sin contar los que vienen de caché (son
 * muy baratos). Al pasarlo se para y te pide permiso para seguir.
 */
export const BUDGET_TOKENS: Record<Task['budget'], number> = {
  bajo: 150_000,
  medio: 500_000,
  alto: 1_500_000,
};

/** Lo que cuenta para el presupuesto: entrada sin caché más salida. */
export function budgetTokens(usage: Usage): number {
  return usage.inputTokens + usage.outputTokens;
}

/** Herramienta con la que se pide seguir pasándose del presupuesto. */
export const BUDGET_TOOL = 'Presupuesto';

/**
 * El esfuerzo con el que trabaja una tarea: el que le dio tu tabla de niveles
 * al lanzarla; si aún no arrancó, el que va de serie con su nivel.
 */
export function taskEffort(task: Task): Effort {
  return task.plan?.effort ?? BUDGET_EFFORT[task.budget];
}

const BUDGET_EFFORT: Record<Task['budget'], Effort> = {
  bajo: 'baja',
  medio: 'media',
  alto: 'alta',
};

/** El último modelo exacto que contó el CLI de un alumno en alguna de sus tareas. */
export function lastModel(tasks: readonly Task[], agentId: string): string | null {
  for (let i = tasks.length - 1; i >= 0; i -= 1) {
    const task = tasks[i];
    if (task?.agentId === agentId && task.model) return task.model;
  }
  return null;
}

/**
 * El modelo exacto de un alumno: el que contó su CLI en esa tarea; si no, el
 * último con el que trabajó de verdad (tu tabla de niveles puede darle otro
 * que el de tu CLI); si aún no ha trabajado, el de tu configuración del CLI.
 */
export function agentModel(
  agent: Pick<Agent, 'providerId'>,
  clis: CliStatus | null,
  taskModel: string | null = null,
  lastSeen: string | null = null,
): string {
  const configured = isRealProvider(agent.providerId) ? clis?.[agent.providerId].model : null;
  return taskModel ?? lastSeen ?? configured ?? t.core.defaultModel;
}

/** «Codex · gpt-6.2-sol · esfuerzo media»: qué agente, qué modelo y, en una tarea, cuánto piensa. */
export function agentLabel(
  agent: Pick<Agent, 'providerId'>,
  providerName: string | undefined,
  clis: CliStatus | null,
  taskModel: string | null = null,
  lastSeen: string | null = null,
  effort: Effort | null = null,
): string {
  const model = agentModel(agent, clis, taskModel, lastSeen);
  const name = providerName ?? agent.providerId;
  const who = model.toLowerCase().startsWith(name.toLowerCase()) ? model : `${name} · ${model}`;
  return effort ? t.core.withEffort(who, EFFORT_WORDS[effort]) : who;
}

/** «12,3 mil» o «1,2 M» tokens, para que quepa en la barra. */
export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000)
    return `${(n / 1000).toLocaleString(t.locale, { maximumFractionDigits: 1 })} ${t.core.thousands}`;
  return `${(n / 1_000_000).toLocaleString(t.locale, { maximumFractionDigits: 1 })} M`;
}
