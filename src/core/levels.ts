import { z } from 'zod';
import { BudgetSchema, EffortSchema, type Budget, type Effort, type Task } from './types';

/** Las IAs con alumnos reales (las mismas que REAL_PROVIDERS en live.ts, sin importarlo para no hacer un ciclo). */
type RealProvider = 'codex' | 'claude';

/**
 * Modelo y esfuerzo por nivel. El profesor solo elige el nivel de cada tarea
 * (bajo, medio, alto) y esta tabla, que editas en Ajustes de la escuela, lo
 * traduce a un modelo y un esfuerzo para cada IA. El reparto lo hace la app
 * con este código, nunca un modelo.
 */

/**
 * Nombre de un modelo tal como lo entiende su CLI («opus», «gpt-6.2-sol»,
 * «claude-opus-5-5[1m]»). Sin espacios ni comillas: va como argumento del CLI.
 */
export const ModelNameSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][\w.:[\]-]{0,79}$/, 'Nombre de modelo no válido');

/** Lo que usa un alumno en un nivel. model null: el modelo que tenga configurado su CLI. */
export const LevelPlanSchema = z.object({
  model: ModelNameSchema.nullable(),
  effort: EffortSchema,
});
export type LevelPlan = z.infer<typeof LevelPlanSchema>;

const LevelRowSchema = z.object({
  bajo: LevelPlanSchema,
  medio: LevelPlanSchema,
  alto: LevelPlanSchema,
});

export const LevelTableSchema = z.object({
  codex: LevelRowSchema,
  claude: LevelRowSchema,
});
export type LevelTable = z.infer<typeof LevelTableSchema>;

export const LEVELS: readonly Budget[] = BudgetSchema.options;

export const LEVEL_WORDS: Record<Budget, string> = {
  bajo: 'Bajo',
  medio: 'Medio',
  alto: 'Alto',
};

export const EFFORT_WORDS: Record<Effort, string> = {
  baja: 'bajo',
  media: 'medio',
  alta: 'alto',
};

/**
 * De serie, cada nivel usa el modelo de tu CLI y solo cambia el esfuerzo:
 * igual que antes de existir la tabla. Tú decides en Ajustes qué modelo va
 * en cada nivel.
 */
const DEFAULT_ROW = {
  bajo: { model: null, effort: 'baja' },
  medio: { model: null, effort: 'media' },
  alto: { model: null, effort: 'alta' },
} as const satisfies z.input<typeof LevelRowSchema>;

export const DEFAULT_LEVELS: LevelTable = {
  codex: structuredClone(DEFAULT_ROW),
  claude: structuredClone(DEFAULT_ROW),
};

/** Modelos que conoce cada CLI por su alias, para sugerirlos al escribir. */
export const MODEL_HINTS: Record<RealProvider, readonly string[]> = {
  codex: [],
  claude: ['haiku', 'sonnet', 'opus'],
};

/** Lee la tabla guardada; si falta o está mal, la de serie (nunca rompe el arranque). */
export function parseLevels(raw: string | null): LevelTable {
  if (!raw) return structuredClone(DEFAULT_LEVELS);
  try {
    const parsed = LevelTableSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : structuredClone(DEFAULT_LEVELS);
  } catch {
    return structuredClone(DEFAULT_LEVELS);
  }
}

/** Qué modelo y esfuerzo tocan a una IA en un nivel, según tu tabla. */
export function resolveLevel(table: LevelTable, provider: RealProvider, level: Budget): LevelPlan {
  return table[provider][level];
}

/** Cambia una casilla de la tabla sin tocar las demás. */
export function withLevel(
  table: LevelTable,
  provider: RealProvider,
  level: Budget,
  plan: Partial<LevelPlan>,
): LevelTable {
  return {
    ...table,
    [provider]: { ...table[provider], [level]: { ...table[provider][level], ...plan } },
  };
}

/**
 * Con qué trabaja (o trabajará) una tarea: lo que se usó al lanzarla si ya
 * arrancó; si no, lo que dice hoy tu tabla para su nivel.
 */
export function taskPlan(task: Pick<Task, 'plan' | 'budget' | 'providerId'>, table: LevelTable) {
  if (task.plan) return task.plan;
  const provider =
    task.providerId === 'codex' || task.providerId === 'claude' ? task.providerId : null;
  return provider
    ? resolveLevel(table, provider, task.budget)
    : { model: null, effort: DEFAULT_ROW[task.budget].effort };
}

/** «medio · sonnet · esfuerzo medio»: lo que enseña la ficha en su fila «Nivel». */
export function planLabel(level: Budget, plan: LevelPlan, cliModel: string | null = null): string {
  const model = plan.model ?? cliModel ?? 'modelo de tu CLI';
  return `${LEVEL_WORDS[level].toLowerCase()} · ${model} · esfuerzo ${EFFORT_WORDS[plan.effort]}`;
}
