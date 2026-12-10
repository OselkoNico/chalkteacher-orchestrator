import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { detectTestCommand, NOTES_DIR, notesPath } from '../../src/core/odd';

/**
 * La parte de ODD que toca el disco: la ficha de las tareas largas en la
 * carpeta de la tarea y mirar si el proyecto tiene pruebas. Todo lo hace la
 * app, sin gastar tokens.
 */

const run = promisify(execFile);

/**
 * Que git no vea la carpeta de fichas en ningún worktree del repositorio: así
 * no sale en el diff que revisas ni se confirma al aprobar. Se apunta en
 * .git/info/exclude (local, no se sube) y solo una vez.
 */
export async function excludeNotes(repo: string): Promise<void> {
  const { stdout } = await run('git', ['rev-parse', '--git-common-dir'], { cwd: repo });
  const common = stdout.trim();
  const file = join(isAbsolute(common) ? common : join(repo, common), 'info', 'exclude');
  const line = `/${NOTES_DIR}/`;
  const current = existsSync(file) ? await readFile(file, 'utf8') : '';
  if (current.split('\n').some((l) => l.trim() === line)) return;
  await mkdir(dirname(file), { recursive: true });
  const sep = current === '' || current.endsWith('\n') ? '' : '\n';
  await appendFile(file, `${sep}# Fichas de tareas de Chalkteacher\n${line}\n`);
}

/**
 * Deja la ficha inicial de una tarea larga en su carpeta. Si ya existe (la
 * tarea vuelve tras un permiso, un reinicio o «Pedir cambios»), no se toca:
 * es el progreso que ha ido apuntando el alumno. Devuelve su ruta relativa.
 */
export async function writeNotes(
  repo: string,
  dir: string,
  taskId: string,
  content: string,
): Promise<string> {
  await excludeNotes(repo);
  const rel = notesPath(taskId);
  const file = join(dir, rel);
  if (!existsSync(file)) {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content, { flag: 'wx' });
  }
  return rel;
}

/** La ficha de la tarea, si la tiene en su carpeta. */
export function notesIn(dir: string, taskId: string): string | null {
  const rel = notesPath(taskId);
  return existsSync(join(dir, rel)) ? rel : null;
}

/** Cómo se ejecutan las pruebas en esa carpeta, o null si no se ve. */
export async function testCommandIn(dir: string): Promise<string | null> {
  const pkg = await readFile(join(dir, 'package.json'), 'utf8').catch(() => null);
  const names = await readdir(dir).catch(() => [] as string[]);
  return detectTestCommand(pkg, names);
}
