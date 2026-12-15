import { t } from '../i18n';

/**
 * Horarios en formato cron de cinco campos, en tu hora local:
 * «minuto hora día-del-mes mes día-de-la-semana». Admite `*`, listas
 * (`1,15`), rangos (`1-5`) y pasos (`*\/15`, `9-17/2`). El domingo es 0 (o 7).
 * Es puro código: calcular la próxima vez nunca llama a un modelo.
 */

export interface Cron {
  minutes: ReadonlySet<number>;
  hours: ReadonlySet<number>;
  days: ReadonlySet<number>;
  months: ReadonlySet<number>;
  weekdays: ReadonlySet<number>;
  /** Si el día del mes o el de la semana vienen con `*` (cambia cómo se combinan). */
  anyDay: boolean;
  anyWeekday: boolean;
}

const FIELDS: [min: number, max: number][] = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
];

/** Lo más a menudo que se deja repetir una automatización: cada hora como mucho. */
export const MIN_INTERVAL_MS = 60 * 60_000;

function field(text: string, [min, max]: [number, number]): Set<number> | null {
  const values = new Set<number>();
  for (const part of text.split(',')) {
    const match = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part);
    if (!match) return null;
    const step = match[4] ? Number(match[4]) : 1;
    let from = min;
    let to = max;
    if (match[1] !== '*') {
      from = Number(match[2]);
      to = match[3] ? Number(match[3]) : match[4] ? max : from;
    }
    if (step < 1 || from < min || to > max || from > to) return null;
    for (let v = from; v <= to; v += step) values.add(v);
  }
  return values;
}

/** Lee una expresión cron; null si no es válida. */
export function parseCron(expression: string): Cron | null {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const sets = parts.map((part, i) => field(part, FIELDS[i] as [number, number]));
  if (sets.some((s) => s === null)) return null;
  const [minutes, hours, days, months, weekdays] = sets as Set<number>[];
  // El domingo vale como 0 y como 7.
  if (weekdays?.has(7)) weekdays.add(0);
  return {
    minutes: minutes as Set<number>,
    hours: hours as Set<number>,
    days: days as Set<number>,
    months: months as Set<number>,
    weekdays: weekdays as Set<number>,
    anyDay: parts[2] === '*',
    anyWeekday: parts[4] === '*',
  };
}

function dayMatches(cron: Cron, date: Date): boolean {
  const byDay = cron.days.has(date.getDate());
  const byWeekday = cron.weekdays.has(date.getDay());
  // Como en cron: si se fijan los dos, vale cualquiera de ellos.
  if (!cron.anyDay && !cron.anyWeekday) return byDay || byWeekday;
  return byDay && byWeekday;
}

/** La próxima vez que toca, estrictamente después de `after`. null si nunca (p. ej. 31 de febrero). */
export function nextRun(cron: Cron, after: number): number | null {
  const date = new Date(after);
  date.setSeconds(0, 0);
  date.setMinutes(date.getMinutes() + 1);
  // Como mucho, cinco años por delante: más allá, no va a tocar nunca.
  const limit = after + 5 * 366 * 24 * 3600_000;
  while (date.getTime() <= limit) {
    if (!cron.months.has(date.getMonth() + 1)) {
      date.setMonth(date.getMonth() + 1, 1);
      date.setHours(0, 0, 0, 0);
      continue;
    }
    if (!dayMatches(cron, date)) {
      date.setDate(date.getDate() + 1);
      date.setHours(0, 0, 0, 0);
      continue;
    }
    if (!cron.hours.has(date.getHours())) {
      date.setHours(date.getHours() + 1, 0, 0, 0);
      continue;
    }
    if (!cron.minutes.has(date.getMinutes())) {
      date.setMinutes(date.getMinutes() + 1, 0, 0);
      continue;
    }
    return date.getTime();
  }
  return null;
}

/**
 * ¿Se repite demasiado a menudo? Cada tarea gasta tokens: menos de una hora
 * entre dos veces seguidas no se admite.
 */
export function tooFrequent(cron: Cron, from: number): boolean {
  let previous = nextRun(cron, from);
  for (let i = 0; i < 48 && previous !== null; i++) {
    const next = nextRun(cron, previous);
    if (next === null) return false;
    if (next - previous < MIN_INTERVAL_MS) return true;
    previous = next;
  }
  return false;
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * El horario en palabras para los casos de siempre («cada día a las 09:00»,
 * «de lunes a viernes a las 08:30», «cada lunes a las 09:00», «cada hora»).
 * Lo demás se enseña tal cual, con la expresión.
 */
export function cronLabel(expression: string): string {
  const s = t.cron;
  const cron = parseCron(expression);
  if (!cron) return s.invalid;
  const [min, hour, day, month, weekday] = expression.trim().split(/\s+/);
  const oneMinute = /^\d+$/.test(min ?? '') ? Number(min) : null;
  const oneHour = /^\d+$/.test(hour ?? '') ? Number(hour) : null;
  if (oneMinute !== null && hour === '*' && day === '*' && month === '*' && weekday === '*') {
    return s.everyHour(pad(oneMinute));
  }
  if (oneMinute === null || oneHour === null || month !== '*') return s.custom(expression.trim());
  const time = `${pad(oneHour)}:${pad(oneMinute)}`;
  if (day === '*' && weekday === '*') return s.daily(time);
  if (day === '*' && (weekday === '1-5' || weekday === '1,2,3,4,5')) return s.weekdays(time);
  if (day === '*' && /^\d$/.test(weekday ?? '')) {
    return s.weekly(s.dayNames[Number(weekday) % 7] ?? '', time);
  }
  if (/^\d+$/.test(day ?? '') && weekday === '*') return s.monthly(Number(day), time);
  return s.custom(expression.trim());
}
