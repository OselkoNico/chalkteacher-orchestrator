import { z } from 'zod';
import { EffortSchema, FileChangeSchema, UsageSchema, type Task, type Usage } from './types';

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
  /** Tokens gastados hasta ahora en la tarea (total, no la diferencia). */
  z.object({ kind: z.literal('uso'), usage: UsageSchema }),
  z.object({ kind: z.literal('aviso'), text: z.string().max(2000) }),
]);
export type LiveEvent = z.infer<typeof LiveEventSchema>;

export const RunResultSchema = z.object({
  ok: z.boolean(),
  summary: z.string().max(4000).nullable(),
  error: z.string().max(2000).nullable(),
  usage: UsageSchema.nullable(),
  files: z.array(FileChangeSchema).max(500),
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
});
export type StartAgentRequest = z.infer<typeof StartAgentRequestSchema>;

export const AgentEventMessageSchema = z.object({ taskId: TaskIdSchema, event: LiveEventSchema });
export const AgentDoneMessageSchema = z.object({ taskId: TaskIdSchema, result: RunResultSchema });
export type AgentEventMessage = z.infer<typeof AgentEventMessageSchema>;
export type AgentDone = z.infer<typeof AgentDoneMessageSchema>;

export const CliInfoSchema = z.object({ version: z.string().max(40).nullable() });
export const CliStatusSchema = z.object({ codex: CliInfoSchema, claude: CliInfoSchema });
export type CliStatus = z.infer<typeof CliStatusSchema>;

export const ConfirmMessageSchema = z.string().min(1).max(200);

/**
 * El encargo que recibe el alumno real. Corto y concreto: cada palabra de más
 * se paga en tokens, y lo que no está aquí lo tiene que descubrir él.
 */
export function buildPrompt(task: Task): string {
  const lines = [`Tarea ${task.id}: ${task.title}`];
  if (task.description) lines.push('', task.description);
  if (task.doneWhen) lines.push('', `Está terminada cuando: ${task.doneWhen}`);
  if (task.limits) lines.push('', `Límites: ${task.limits}`);
  lines.push(
    '',
    'Reglas:',
    '- Trabaja solo dentro de esta carpeta. Ya estás en la rama de la tarea.',
    '- No hagas commit, push ni cambies de rama: la persona revisa y confirma.',
    '- Si hay pruebas, ejecútalas antes de terminar.',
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

/** «12,3 mil» o «1,2 M» tokens, para que quepa en la barra. */
export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000)
    return `${(n / 1000).toLocaleString('es-ES', { maximumFractionDigits: 1 })} mil`;
  return `${(n / 1_000_000).toLocaleString('es-ES', { maximumFractionDigits: 1 })} M`;
}
