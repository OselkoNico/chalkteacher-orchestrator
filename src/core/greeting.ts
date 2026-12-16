import { z } from 'zod';
import type { ClassroomState } from './types';
import { t } from '../i18n';

/**
 * El saludo al director al abrir la app. Lo monta el código con lo que ya
 * hay en el aula, sin llamar a ningún modelo: buenos días (o tardes, o
 * noches) y qué te espera, en una línea.
 */

/** Tu nombre tal como te llama la app. Vacío: «director» a secas. */
export const PrincipalNameSchema = z
  .string()
  .max(40)
  .transform((name) =>
    name
      .replace(/[<>\n\r\t]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );

export interface Greeting {
  title: string;
  /** Lo pendiente, ya en frases cortas. Vacío si no hay nada. */
  items: string[];
}

/** Mañana de 6 a 13, tarde de 13 a 21 y noche el resto, en tu hora local. */
export function partOfDay(now: Date): 'morning' | 'afternoon' | 'night' {
  const hour = now.getHours();
  if (hour >= 6 && hour < 13) return 'morning';
  if (hour >= 13 && hour < 21) return 'afternoon';
  return 'night';
}

export function principalGreeting(name: string, now: Date, state: ClassroomState): Greeting {
  const g = t.greeting;
  const title = g.hello[partOfDay(now)](name.trim());
  const open = state.tasks.filter((task) => !task.archived);
  const count = (fn: (task: (typeof open)[number]) => boolean) => open.filter(fn).length;

  const review = count((task) => task.status === 'en_revision');
  const permission = count((task) => task.permission !== null);
  const interrupted = count((task) => task.interruption === 'esperando');
  const board = count((task) => task.status === 'lista' || task.status === 'bloqueada');
  const scheduled = open
    .filter((task) => task.status === 'programada' && task.scheduledAt !== null)
    .map((task) => task.scheduledAt ?? 0)
    .filter((at) => at > now.getTime())
    .sort((a, b) => a - b)[0];

  const items: string[] = [];
  if (review > 0) items.push(g.review(review));
  if (permission > 0) items.push(g.permission(permission));
  if (interrupted > 0) items.push(g.interrupted(interrupted));
  if (board > 0) items.push(g.board(board));
  if (scheduled !== undefined) items.push(g.nextScheduled(timeLabel(new Date(scheduled), now)));
  return { title, items };
}

/** «a las 09:30» hoy, o «el mar. a las 09:30» otro día. */
function timeLabel(date: Date, now: Date): string {
  const time = new Intl.DateTimeFormat(t.locale, { hour: '2-digit', minute: '2-digit' }).format(
    date,
  );
  if (date.toDateString() === now.toDateString()) return t.greeting.today(time);
  const day = new Intl.DateTimeFormat(t.locale, { weekday: 'short' }).format(date);
  return t.greeting.otherDay(day, time);
}
