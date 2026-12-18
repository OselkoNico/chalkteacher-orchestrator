import { z } from 'zod';
import { nextRun, parseCron, tooFrequent } from './cron';
import { t } from '../i18n';

/**
 * Automatizaciones: una ficha que se repite según un horario cron. Cuando
 * toca, la app apunta en la pizarra una tarea nueva con esa ficha, sin
 * gastar ni un token hasta que un alumno la coge. Si la de la vez anterior
 * sigue abierta, esa vez se salta: nunca se amontonan copias.
 */

export const MAX_AUTOMATIONS = 20;

export const AutomationIdSchema = z.string().regex(/^A\d{1,6}$/);

/** Lo que se copia en cada tarea nueva: la ficha sin fecha ni dependencias. */
export const AutomationTemplateSchema = z.object({
  title: z.string().trim().min(3).max(120),
  description: z.string().max(2000).default(''),
  request: z.string().max(4000).nullable().default(null),
  doneWhen: z.string().max(500).default(''),
  limits: z.string().max(500).default(''),
  budget: z.enum(['bajo', 'medio', 'alto']).default('medio'),
  gate: z.boolean().default(false),
  providerId: z.string().min(1),
  assignedAgentId: z.string().min(1).nullable().default(null),
  zone: z.string().trim().min(1).max(60),
  files: z
    .array(z.string().regex(/^[\w./-]{1,120}$/))
    .max(20)
    .default([]),
});
export type AutomationTemplate = z.infer<typeof AutomationTemplateSchema>;

/**
 * Una plantilla del Baúl de ideas: la misma ficha, pero sin IA ni zona fijas.
 * La IA se elige al mandar la idea a la pizarra o al programarla.
 */
export const IdeaTemplateSchema = AutomationTemplateSchema.extend({
  providerId: z.string().default(''),
  zone: z.string().trim().max(60).default(''),
});
export type IdeaTemplate = z.infer<typeof IdeaTemplateSchema>;

/** Una expresión cron válida y que no se repita más de una vez por hora. */
export const CronExpressionSchema = z
  .string()
  .trim()
  .max(100)
  .refine((value) => parseCron(value) !== null, t.cron.invalid);

export const AutomationSchema = z.object({
  id: AutomationIdSchema,
  cron: CronExpressionSchema,
  template: AutomationTemplateSchema,
  enabled: z.boolean(),
  createdAt: z.number(),
  /** Cuándo toca la próxima vez. null: el horario ya no vuelve a tocar. */
  nextRunAt: z.number().nullable(),
  lastRunAt: z.number().nullable().default(null),
  /** La última tarea que creó: mientras siga abierta, no se crea otra. */
  lastTaskId: z.string().nullable().default(null),
  runs: z.number().int().min(0).default(0),
  /** Veces que se saltó porque la anterior seguía abierta. */
  skipped: z.number().int().min(0).default(0),
});
export type Automation = z.infer<typeof AutomationSchema>;

/** ¿Vale ese horario para una automatización? Devuelve el motivo si no. */
export function cronProblem(expression: string, now: number): string | null {
  const cron = parseCron(expression);
  if (!cron) return t.cron.invalid;
  if (nextRun(cron, now) === null) return t.cron.never;
  if (tooFrequent(cron, now)) return t.cron.tooOften;
  return null;
}

/** La próxima vez que toca después de `after`, o null. */
export function nextRunAt(expression: string, after: number): number | null {
  const cron = parseCron(expression);
  return cron ? nextRun(cron, after) : null;
}
