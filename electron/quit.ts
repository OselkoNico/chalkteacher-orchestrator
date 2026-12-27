import type { Strings } from '../src/i18n';

/**
 * El aviso antes de salir de la app: quién está trabajando (se pararía) y
 * quién espera tu permiso (seguirá esperando al volver).
 */

/** Qué decir antes de salir, o null si no hay nada a medias. */
export function quitWarning(
  working: readonly string[],
  waiting: readonly string[],
  words: Strings['system']['quit'],
): { title: string; detail: string } | null {
  const asking = waiting.filter((id) => !working.includes(id));
  if (working.length === 0 && asking.length === 0) return null;
  const lines: string[] = [];
  if (working.length > 0) lines.push(words.working(working));
  if (asking.length > 0) lines.push(words.waiting(asking));
  return { title: words.message(working.length + asking.length), detail: lines.join('\n\n') };
}
