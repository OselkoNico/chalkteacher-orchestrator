import { z } from 'zod';
import type { Usage } from './types';
import { t } from '../i18n';

/**
 * Los límites de uso de cada IA con suscripción: la ventana de 5 horas y la
 * semanal. Los datos salen solo de lo que cada CLI ya escribe en tu ordenador
 * (Claude Code en su salida, Codex en sus sesiones guardadas). Leerlos nunca
 * llama a un modelo, y si no hay dato se dice «sin dato»: nunca se inventa.
 */

export const LimitWindowSchema = z.object({
  /** Cuánto llevas gastado de esta ventana, de 0 a 100. */
  usedPercent: z.number().min(0).max(1000),
  /** Cuándo se reinicia, en milisegundos. null: el CLI no lo dice. */
  resetsAt: z.number().int().positive().nullable(),
});
export type LimitWindow = z.infer<typeof LimitWindowSchema>;

export const ProviderLimitsSchema = z.object({
  fiveHour: LimitWindowSchema.nullable(),
  weekly: LimitWindowSchema.nullable(),
  /** Cuándo lo dijo el CLI por última vez, en milisegundos. */
  seenAt: z.number().int().positive(),
});
export type ProviderLimits = z.infer<typeof ProviderLimitsSchema>;

export const LimitsSnapshotSchema = z.object({
  codex: ProviderLimitsSchema.nullable(),
  claude: ProviderLimitsSchema.nullable(),
});
export type LimitsSnapshot = z.infer<typeof LimitsSnapshotSchema>;

export const NO_LIMITS: LimitsSnapshot = { codex: null, claude: null };

/** Lo que hay que enseñar de una ventana: aviso al 80 % y al 95 %. */
export type LimitLevel = 'ok' | 'aviso' | 'alto';

/** Desde aquí una IA no empieza tareas nuevas: lo que queda es para acabar lo que está en marcha. */
export const LIMIT_STOP = 95;

export function limitLevel(percent: number): LimitLevel {
  if (percent >= LIMIT_STOP) return 'alto';
  if (percent >= 80) return 'aviso';
  return 'ok';
}

/**
 * La ventana tal y como vale ahora: si ya pasó su hora de reinicio, lo que se
 * sabía ya no sirve y es «sin dato» hasta que el CLI vuelva a contarlo.
 */
export function currentWindow(window: LimitWindow | null, now: number): LimitWindow | null {
  if (!window) return null;
  if (window.resetsAt !== null && window.resetsAt <= now) return null;
  return window;
}

const HOUR_MS = 3600_000;

/**
 * Si una IA ha llegado al tope en alguna de sus ventanas, hasta cuándo no
 * empieza tareas nuevas (la última en reiniciarse; null: el CLI no dio la
 * hora). null: puede empezar. Sin dato nunca se frena, y un dato sin hora de
 * reinicio caduca a lo que dura su ventana, para no frenarla para siempre.
 */
export function limitPause(
  limits: ProviderLimits | null,
  now: number,
): { resetsAt: number | null } | null {
  if (!limits) return null;
  const full = [
    { window: limits.fiveHour, length: 5 * HOUR_MS },
    { window: limits.weekly, length: 7 * 24 * HOUR_MS },
  ].flatMap(({ window, length }) => {
    const current = currentWindow(window, now);
    if (!current || current.usedPercent < LIMIT_STOP) return [];
    if (current.resetsAt === null && limits.seenAt + length <= now) return [];
    return [current.resetsAt];
  });
  if (full.length === 0) return null;
  const known = full.filter((at) => at !== null);
  return { resetsAt: known.length === full.length ? Math.max(...known) : null };
}

/** Se queda con lo más reciente de cada ventana (cada CLI puede contar solo una). */
export function mergeLimits(
  old: ProviderLimits | null,
  next: ProviderLimits | null,
): ProviderLimits | null {
  if (!next) return old;
  if (!old || next.seenAt >= old.seenAt) {
    return {
      fiveHour: next.fiveHour ?? old?.fiveHour ?? null,
      weekly: next.weekly ?? old?.weekly ?? null,
      seenAt: next.seenAt,
    };
  }
  return {
    fiveHour: old.fiveHour ?? next.fiveHour,
    weekly: old.weekly ?? next.weekly,
    seenAt: old.seenAt,
  };
}

function get(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Segundos o milisegundos desde 1970 → milisegundos. */
function epochMs(value: unknown): number | null {
  const n = num(value);
  if (n === null || n <= 0) return null;
  return Math.round(n < 1e11 ? n * 1000 : n);
}

function clampPercent(value: number): number {
  return Math.min(1000, Math.max(0, Math.round(value * 10) / 10));
}

/**
 * Una línea de `claude -p --output-format stream-json`:
 * {"type":"rate_limit_event","rate_limit_info":{…,"unifiedWindows":{"five_hour":
 * {"utilization":0.37,"resetsAt":1796844600},"seven_day":{…}}}}.
 * utilization va de 0 a 1 y resetsAt en segundos. Sin unifiedWindows, solo
 * se sabe la ventana que nombra rateLimitType, y solo si trae utilization.
 */
export function claudeRateLimit(line: unknown, now: number): ProviderLimits | null {
  if (get(line, 'type') !== 'rate_limit_event') return null;
  const info = get(line, 'rate_limit_info');
  const windows = get(info, 'unifiedWindows');
  const read = (raw: unknown): LimitWindow | null => {
    const utilization = num(get(raw, 'utilization'));
    if (utilization === null || utilization < 0) return null;
    return {
      usedPercent: clampPercent(utilization * 100),
      resetsAt: epochMs(get(raw, 'resetsAt')),
    };
  };
  let fiveHour = read(get(windows, 'five_hour'));
  let weekly = read(get(windows, 'seven_day'));
  const type = get(info, 'rateLimitType');
  if (!fiveHour && type === 'five_hour') fiveHour = read(info);
  if (!weekly && type === 'seven_day') weekly = read(info);
  if (!fiveHour && !weekly) return null;
  return { fiveHour, weekly, seenAt: now };
}

/**
 * Una línea de las sesiones guardadas de Codex (~/.codex/sessions/…/rollout-*.jsonl):
 * {"timestamp":"…","type":"event_msg","payload":{"type":"token_count","rate_limits":
 * {"primary":{"used_percent":12.0,"window_minutes":300,"resets_at":1796844600},
 * "secondary":{…,"window_minutes":10080}}}}. Versiones antiguas daban
 * resets_in_seconds en vez de resets_at.
 */
export function codexRateLimit(line: unknown): ProviderLimits | null {
  const payload = get(line, 'payload');
  if (get(line, 'type') !== 'event_msg' || get(payload, 'type') !== 'token_count') return null;
  const limits = get(payload, 'rate_limits');
  if (typeof limits !== 'object' || limits === null) return null;
  const stamp = Date.parse(String(get(line, 'timestamp') ?? ''));
  if (!Number.isFinite(stamp)) return null;
  let fiveHour: LimitWindow | null = null;
  let weekly: LimitWindow | null = null;
  for (const [key, fallback] of [
    ['primary', 'cinco'],
    ['secondary', 'semana'],
  ] as const) {
    const raw = get(limits, key);
    const used = num(get(raw, 'used_percent'));
    if (used === null || used < 0) continue;
    const inSeconds = num(get(raw, 'resets_in_seconds'));
    const window: LimitWindow = {
      usedPercent: clampPercent(used),
      resetsAt:
        epochMs(get(raw, 'resets_at')) ??
        (inSeconds !== null && inSeconds >= 0 ? stamp + Math.round(inSeconds * 1000) : null),
    };
    const minutes = num(get(raw, 'window_minutes'));
    const kind = minutes === null ? fallback : minutes <= 24 * 60 ? 'cinco' : 'semana';
    if (kind === 'cinco') fiveHour ??= window;
    else weekly ??= window;
  }
  if (!fiveHour && !weekly) return null;
  return { fiveHour, weekly, seenAt: stamp };
}

/**
 * Lo gastado por tarea, separado como se cobra: los tokens de la tarea
 * (entrada nueva y salida), los que vienen de caché (mucho más baratos) y el
 * coste que estima el CLI, si lo da.
 */
export interface UsageTotals {
  taskTokens: number;
  cachedTokens: number;
  costUsd: number | null;
  tasks: number;
}

export function usageTotals(usages: (Usage | null)[]): UsageTotals {
  const totals: UsageTotals = { taskTokens: 0, cachedTokens: 0, costUsd: null, tasks: 0 };
  for (const usage of usages) {
    if (!usage) continue;
    totals.tasks += 1;
    totals.taskTokens += usage.inputTokens + usage.outputTokens;
    totals.cachedTokens += usage.cachedTokens;
    if (usage.costUsd !== null) totals.costUsd = (totals.costUsd ?? 0) + usage.costUsd;
  }
  return totals;
}

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

/** «a las 18:40», «mañana a las 9:00» o «el jue a las 10:00». */
export function formatReset(resetsAt: number | null, now: number): string {
  if (resetsAt === null) return t.core.noResetTime;
  const at = new Date(resetsAt);
  const time = at.toLocaleTimeString(t.locale, { hour: '2-digit', minute: '2-digit' });
  const today = new Date(now);
  if (sameDay(at, today)) return t.core.resetToday(time);
  const tomorrow = new Date(now + 24 * 3600 * 1000);
  if (sameDay(at, tomorrow)) return t.core.resetTomorrow(time);
  const day = at.toLocaleDateString(t.locale, { weekday: 'short' }).replace('.', '');
  return t.core.resetOn(day, time);
}

const tokensText = (n: number): string => {
  if (n < 1000) return String(n);
  if (n < 1_000_000)
    return `${(n / 1000).toLocaleString(t.locale, { maximumFractionDigits: 1 })} ${t.core.thousands}`;
  return `${(n / 1_000_000).toLocaleString(t.locale, { maximumFractionDigits: 1 })} M`;
};

export const formatUsd = (usd: number): string =>
  t.core.usd(usd.toLocaleString(t.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

/**
 * Lo que gasta un alumno, en tres partes: tokens de la tarea, caché y coste.
 * Codex solo da cifras al acabar cada turno y nunca da coste; Claude Code da
 * los tokens en vivo y el coste al acabar. Lo que aún no se sabe lo dice así.
 */
export function describeUsage(
  providerId: string,
  usage: Usage | null,
  running: boolean,
): { task: string; cache: string; cost: string } {
  const later = t.core.atTheEnd;
  const noData = t.core.noData;
  if (!usage) {
    const pending = running && providerId === 'codex' ? later : noData;
    return {
      task: pending,
      cache: pending,
      cost: providerId === 'codex' ? noData : running ? later : noData,
    };
  }
  return {
    task: t.core.tokens(tokensText(usage.inputTokens + usage.outputTokens)),
    cache: t.core.cached(tokensText(usage.cachedTokens)),
    cost:
      usage.costUsd !== null
        ? formatUsd(usage.costUsd)
        : providerId === 'claude' && running
          ? later
          : noData,
  };
}
