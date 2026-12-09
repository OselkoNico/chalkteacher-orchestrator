import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { FileChange } from '../../src/core/types';

/**
 * Lo que hace la app con git. Cada tarea trabaja en su propio worktree (una
 * copia del repositorio en otra carpeta, con su rama), así dos alumnos nunca
 * pisan los archivos del otro ni tu copia de trabajo.
 */

const run = promisify(execFile);

async function git(cwd: string, args: string[], maxBuffer = 10 * 1024 * 1024): Promise<string> {
  const { stdout } = await run('git', args, { cwd, maxBuffer, timeout: 60_000 });
  return stdout;
}

/** La raíz del repositorio que contiene esa carpeta, o null si no es un repositorio. */
export async function repoRoot(dir: string): Promise<string | null> {
  try {
    return (await git(dir, ['rev-parse', '--show-toplevel'])).trim() || null;
  } catch {
    return null;
  }
}

async function branchExists(repo: string, branch: string): Promise<boolean> {
  try {
    await git(repo, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]);
    return true;
  } catch {
    return false;
  }
}

/** Los archivos que git conoce en el repositorio (sin los ignorados), hasta un máximo. */
export async function listFiles(
  repo: string,
  max = 5000,
): Promise<{ files: string[]; total: number }> {
  const out = await git(
    repo,
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    50 * 1024 * 1024,
  );
  const all = [...new Set(out.split('\0').filter(Boolean))].sort((a, b) => a.localeCompare(b));
  return { files: all.slice(0, max), total: all.length };
}

/**
 * La ruta absoluta de un archivo del informe, solo si queda dentro del
 * repositorio. Acepta el «:35» de línea que ponen los CLI y lo quita.
 */
export function insideRepo(repo: string, file: string): string | null {
  const clean = file.replace(/^file:\/\//, '').replace(/(:\d+){1,2}$/, '');
  const full = resolve(repo, clean);
  const rel = relative(repo, full);
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? full : null;
}

/** ¿Ya está esa rama dentro de tu HEAD (la fusionaste)? Entonces no hace falta juntarla. */
async function alreadyIn(repo: string, branch: string): Promise<boolean> {
  try {
    await git(repo, ['merge-base', '--is-ancestor', branch, 'HEAD']);
    return true;
  } catch {
    return false;
  }
}

/**
 * Crea (o reutiliza, si ya existe de un intento anterior) el worktree de la
 * tarea. Una tarea nueva sale de tu HEAD; si depende de otras ya aprobadas
 * (bases), se juntan sus ramas para que arranque con ese trabajo aunque aún no
 * lo hayas fusionado. Devuelve qué ramas juntó y cuáles no pudo (por conflictos).
 */
export async function prepareWorktree(
  repo: string,
  branch: string,
  dir: string,
  bases: readonly string[] = [],
): Promise<{ base: string; joined: boolean }[]> {
  if (existsSync(dir)) return [];
  await mkdir(dirname(dir), { recursive: true });
  if (await branchExists(repo, branch)) {
    await git(repo, ['worktree', 'add', dir, branch]);
    return [];
  }
  await git(repo, ['worktree', 'add', '-b', branch, dir, 'HEAD']);
  const notes: { base: string; joined: boolean }[] = [];
  for (const base of bases) {
    if (base === branch || !(await branchExists(repo, base))) continue;
    if (await alreadyIn(repo, base)) continue;
    try {
      // Sin ganchos: los de una rama de alumno no deben ejecutarse aquí.
      await git(dir, ['-c', 'core.hooksPath=/dev/null', 'merge', '--no-edit', base]);
      notes.push({ base, joined: true });
    } catch {
      await git(dir, ['merge', '--abort']).catch(() => '');
      notes.push({ base, joined: false });
    }
  }
  return notes;
}

/** Marca todo lo cambiado y cuenta líneas por archivo. */
export async function collectChanges(dir: string): Promise<FileChange[]> {
  await git(dir, ['add', '-A']);
  const out = await git(dir, ['diff', '--cached', '--numstat', '-z']);
  const changes: FileChange[] = [];
  // Con -z: «añadidas\tquitadas\truta\0». Los binarios traen «-».
  for (const record of out.split('\0')) {
    const match = /^(\d+|-)\t(\d+|-)\t(.+)$/s.exec(record);
    if (!match) continue;
    changes.push({
      path: (match[3] ?? '').slice(0, 500),
      added: match[1] === '-' ? 0 : Number(match[1]),
      removed: match[2] === '-' ? 0 : Number(match[2]),
    });
    if (changes.length >= 500) break;
  }
  return changes;
}

/** El diff completo para revisarlo, cortado si es enorme. */
export async function readPatch(dir: string, maxBytes = 300_000): Promise<string> {
  if (!existsSync(dir)) return '';
  await git(dir, ['add', '-A']);
  const patch = await git(dir, ['diff', '--cached', '--no-color'], 20 * 1024 * 1024);
  return patch.length > maxBytes
    ? `${patch.slice(0, maxBytes)}\n… (cortado: el diff es más largo)`
    : patch;
}

/**
 * Al descartar: quita la carpeta de la tarea y borra su rama, sin tocar tu
 * copia de trabajo. Lo que hubiera hecho el alumno se pierde.
 */
export async function discardWorktree(repo: string, dir: string, branch: string): Promise<void> {
  if (existsSync(dir)) await git(repo, ['worktree', 'remove', '--force', dir]);
  await git(repo, ['worktree', 'prune']).catch(() => '');
  if (await branchExists(repo, branch)) await git(repo, ['branch', '-D', branch]);
}

/**
 * Al aprobar: confirma los cambios en la rama de la tarea y quita su carpeta.
 * La rama se queda en tu repositorio para que la fusiones cuando quieras.
 */
export async function commitAndRemove(
  repo: string,
  dir: string,
  message: string,
): Promise<{ commit: string | null; branch: string; base: string | null }> {
  if (!existsSync(dir)) throw new Error('No encuentro la carpeta de la tarea.');
  await git(dir, ['add', '-A']);
  const staged = await git(dir, ['diff', '--cached', '--name-only']);
  const branch = (await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  let commit: string | null = null;
  if (staged.trim()) {
    // Sin ganchos: un alumno podría haber cambiado los de su rama (.husky…) y se ejecutarían aquí.
    await git(dir, ['commit', '--no-verify', '-m', message]);
    commit = (await git(dir, ['rev-parse', '--short', 'HEAD'])).trim();
  }
  await git(repo, ['worktree', 'remove', '--force', dir]);
  // Sin commit la rama no tiene nada tuyo que fusionar: se borra para no dejar ramas vacías.
  if (!commit) await git(repo, ['branch', '-d', branch]).catch(() => '');
  // La rama en la que estás en tu repositorio: ahí es donde la fusionarías.
  const base = (await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '')).trim();
  return { commit, branch, base: base && base !== 'HEAD' ? base : null };
}
