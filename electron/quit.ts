/**
 * El aviso antes de salir de la app: quién está trabajando (se pararía) y
 * quién espera tu permiso (seguirá esperando al volver).
 */

/** Qué decir antes de salir, o null si no hay nada a medias. */
export function quitWarning(
  working: readonly string[],
  waiting: readonly string[],
): { title: string; detail: string } | null {
  const asking = waiting.filter((id) => !working.includes(id));
  if (working.length === 0 && asking.length === 0) return null;
  const list = (ids: readonly string[]) => ids.join(', ');
  const lines: string[] = [];
  if (working.length > 0) {
    lines.push(
      `${working.length === 1 ? 'Está trabajando' : 'Están trabajando'}: ${list(working)}. Si sales, se paran (con todo lo que hayan arrancado) y al volver podrás reanudarlos donde lo dejaron.`,
    );
  }
  if (asking.length > 0) {
    lines.push(
      `${asking.length === 1 ? 'Espera' : 'Esperan'} tu permiso: ${list(asking)}. Seguirán esperando cuando vuelvas.`,
    );
  }
  const total = working.length + asking.length;
  return {
    title: total === 1 ? '¿Salir con un alumno a medias?' : `¿Salir con ${total} alumnos a medias?`,
    detail: lines.join('\n\n'),
  };
}
