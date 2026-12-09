import type { Task } from './types';

/**
 * ODD (Organic Driven Development) de base, la parte que decide el código y no
 * un modelo: así no gasta tokens y siempre se cumple igual.
 *
 * - El encargo al alumno lleva tus palabras literales, sin resumir: los textos
 *   exactos, los mensajes de error y los ejemplos le llegan intactos.
 * - Una tarea larga (de las que no se pueden retomar solo con el diff) lleva una
 *   ficha en su carpeta, con tu petición literal y lo hecho y lo que falta.
 * - Si el proyecto tiene pruebas, el alumno empieza por la prueba.
 *
 * Cuándo delegar y cuándo no lo dice el prompt del profesor (teacherBrain.ts).
 */

/** Tope de tus palabras literales en una tarea. */
export const REQUEST_MAX = 4000;

/**
 * Tus mensajes al profesor mientras preparabais la ficha, literales. Si no
 * caben, se queda el primero (lo que pediste) y los últimos (lo que decidiste),
 * y se marca el corte: nunca se reescribe nada.
 */
export function literalRequest(messages: readonly string[], max = REQUEST_MAX): string | null {
  const clean = messages.map((m) => m.trim()).filter((m) => m !== '');
  if (clean.length === 0) return null;
  const all = clean.join('\n\n');
  if (all.length <= max) return all;
  const CUT = '[…]';
  const first = clean[0] ?? '';
  if (first.length + CUT.length + 2 >= max) return `${first.slice(0, max - CUT.length - 1)}${CUT}`;
  const tail: string[] = [];
  let used = first.length + CUT.length + 4;
  for (let i = clean.length - 1; i > 0; i -= 1) {
    const message = clean[i] ?? '';
    if (used + message.length + 2 > max) break;
    tail.unshift(message);
    used += message.length + 2;
  }
  return [first, CUT, ...tail].join('\n\n');
}

/** Tus palabras como cita en markdown: cada línea con «> ». */
export function quoted(text: string): string {
  return text
    .split('\n')
    .map((line) => (line.trim() === '' ? '>' : `> ${line}`))
    .join('\n');
}

/**
 * Una tarea es larga cuando no se podría retomar solo con su diff: la marcaste
 * de esfuerzo alto (varias sesiones) o tus requisitos son tan largos que no
 * sobrevivirían a que el CLI compacte su contexto. Nunca por número de archivos.
 */
export function isLongTask(task: Pick<Task, 'budget' | 'request'>): boolean {
  return task.budget === 'alto' || (task.request?.length ?? 0) > 1200;
}

/** Carpeta de las fichas dentro de la carpeta de la tarea. La app no la sube a la rama. */
export const NOTES_DIR = '.chalkteacher';

/** «.chalkteacher/T12.md»: la ficha de una tarea larga, relativa a su carpeta. */
export function notesPath(taskId: string): string {
  return `${NOTES_DIR}/${taskId}.md`;
}

/**
 * La ficha inicial de una tarea larga. La escribe la app (sin tokens) y el
 * alumno solo va rellenando «Hecho» y «Falta». Si ya existe, no se toca: es
 * su progreso.
 */
export function taskNotes(task: Task): string {
  const lines = [`# ${task.id}: ${task.title}`, ''];
  if (task.request) lines.push('## Petición literal', '', quoted(task.request), '');
  if (task.description) lines.push('## Qué hay que hacer', '', task.description, '');
  if (task.doneWhen) lines.push('## Terminada cuando', '', task.doneWhen, '');
  if (task.limits) lines.push('## Límites', '', task.limits, '');
  lines.push(
    '## Hecho',
    '',
    '- (nada todavía)',
    '',
    '## Falta / siguiente paso',
    '',
    '- (por decidir)',
    '',
  );
  return lines.join('\n').slice(0, 12_000);
}

/** La regla de pruebas cuando la app no sabe si el proyecto tiene. */
export const TESTS_RULE_FALLBACK = '- Si hay pruebas, ejecútalas antes de terminar.';

/** La regla de pruebas cuando la app ha visto cómo se ejecutan. */
export function testsFirstRule(command: string): string {
  return `- Este proyecto tiene pruebas (${command}). Si cambias comportamiento, primero escribe o ajusta la prueba que lo demuestra y comprueba que falla; luego implementa. Antes de terminar, pásalas.`;
}

/** Cambia la regla general de pruebas por «prueba primero» si la app sabe cómo se ejecutan. */
export function withTestsFirst(prompt: string, command: string | null): string {
  if (!command) return prompt;
  return prompt.replace(TESTS_RULE_FALLBACK, testsFirstRule(command));
}

/**
 * Cómo se ejecutan las pruebas del proyecto, mirando solo lo que hay en la
 * raíz: el script «test» de package.json o los archivos típicos de otras
 * herramientas. null si no se ve ninguno (entonces no se impone nada).
 */
export function detectTestCommand(
  packageJson: string | null,
  rootFiles: readonly string[],
): string | null {
  if (packageJson) {
    try {
      const pkg = JSON.parse(packageJson) as { scripts?: Record<string, unknown> };
      const test = pkg.scripts?.test;
      if (typeof test === 'string' && test.trim() !== '' && !/no test specified/i.test(test)) {
        return 'npm test';
      }
    } catch {
      // Un package.json roto no es motivo para fallar: se mira lo demás.
    }
  }
  const has = (name: RegExp) => rootFiles.some((f) => name.test(f));
  if (has(/^(vitest|jest)\.config\.[cm]?[jt]s$/))
    return has(/^vitest/) ? 'npx vitest run' : 'npx jest';
  if (has(/^(pytest\.ini|conftest\.py)$/)) return 'pytest';
  if (has(/^Cargo\.toml$/)) return 'cargo test';
  if (has(/^go\.mod$/)) return 'go test ./...';
  return null;
}
