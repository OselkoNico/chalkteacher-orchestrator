import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { FileChange } from '../../src/core/types';
import type { Snapshot } from '../../src/core/review';

/**
 * Lo que hace la app con git. Cada tarea trabaja en su propio worktree (una
 * copia del repositorio en otra carpeta, con su rama), así dos alumnos nunca
 * pisan los archivos del otro ni tu copia de trabajo.
 */

const run = promisify(execFile);

/**
 * Sin ganchos nunca: un repositorio puede guardarlos en una carpeta que los
 * alumnos editan, y esto es fontanería de la app, no un commit tuyo.
 */
async function git(cwd: string, args: string[], maxBuffer = 10 * 1024 * 1024): Promise<string> {
  const { stdout } = await run('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd,
    maxBuffer,
    timeout: 60_000,
  });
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
  query = '',
  offset = 0,
): Promise<{ files: string[]; total: number }> {
  const out = await git(
    repo,
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    50 * 1024 * 1024,
  );
  const all = [
    ...new Set(out.split('\0').filter((x) => x && x.toLowerCase().includes(query.toLowerCase()))),
  ].sort((a, b) => a.localeCompare(b));
  return { files: all.slice(offset, offset + max), total: all.length };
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
      await git(dir, ['merge', '--no-edit', base]);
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
  const out = await git(dir, ['diff', '--cached', '--no-renames', '--numstat', '-z']);
  return parseChanges(out, 500);
}

export async function deliveryFiles(repo: string, branch: string, sha: string, offset: number) {
  const ref = CHECKPOINTS + '/' + branch + '/' + sha;
  const changes = parseChanges(
    await git(repo, ['diff', '--no-renames', '--numstat', '-z', ref + '^', ref, '--']),
    Infinity,
  );
  return { total: changes.length, files: changes.slice(offset, offset + 100) };
}

function parseChanges(out: string, limit: number) {
  const changes: FileChange[] = [];
  // Con -z: «añadidas\tquitadas\truta\0». Los binarios traen «-».
  for (const record of out.split('\0')) {
    const match = /^(\d+|-)\t(\d+|-)\t(.+)$/s.exec(record);
    if (!match) continue;
    changes.push({
      path: limit === Infinity ? (match[3] ?? '') : (match[3] ?? '').slice(0, 500),
      added: match[1] === '-' ? 0 : Number(match[1]),
      removed: match[2] === '-' ? 0 : Number(match[2]),
    });
    if (changes.length >= limit) break;
  }
  return changes;
}

export async function compareDelivery(
  repo: string,
  dir: string,
  branch: string,
  sha: string,
  base: 'original' | 'previous' | 'current',
  previous: string | undefined,
  file: string | undefined,
) {
  const ref = (id: string) => CHECKPOINTS + '/' + branch + '/' + id;
  const from =
    base === 'previous' && previous
      ? ref(previous)
      : base === 'current'
        ? (await git(repo, ['rev-parse', 'HEAD'])).trim()
        : ref(sha) + '^';
  const patch = await git(
    dir,
    [
      '--literal-pathspecs',
      'diff',
      '--no-color',
      '--no-ext-diff',
      '--no-renames',
      from,
      ref(sha),
      '--',
      ...(file ? [file] : []),
    ],
    20 * 1024 * 1024,
  );
  return patch.length > 300000
    ? patch.slice(0, 300000) + '\n… (cortado: el diff es más largo)'
    : patch;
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
 * Al eliminar definitivamente: quita la carpeta de la tarea y borra su rama, sin tocar tu
 * copia de trabajo. Lo que hubiera hecho el alumno se pierde.
 */
export async function discardWorktree(
  repo: string,
  dir: string,
  branch: string,
  checkOnly = false,
): Promise<void> {
  // Si el proceso cae tras retirar la carpeta, solo reintentar con la misma punta.
  const marker = 'refs/chalkteacher/purging/' + branch;
  if (existsSync(dir)) {
    const current = (await git(dir, ['symbolic-ref', 'HEAD'])).trim();
    if (current !== 'refs/heads/' + branch || !(await branchExists(repo, branch)))
      throw new Error('Rama incorrecta o ausente');
    if (checkOnly) return;
    const tip = (await git(dir, ['rev-parse', 'HEAD'])).trim();
    await git(repo, ['update-ref', marker, tip]);
    await git(repo, ['worktree', 'remove', '--force', dir]);
  } else if (checkOnly) throw new Error('Falta la carpeta de la tarea');
  if (await branchExists(repo, branch)) {
    const saved = (await git(repo, ['rev-parse', '--verify', marker]).catch(() => '')).trim();
    const tip = (await git(repo, ['rev-parse', '--verify', 'refs/heads/' + branch])).trim();
    if (!saved || saved !== tip)
      throw new Error('Falta la carpeta o cambió la rama. Se conservan la rama y sus referencias.');
    await git(repo, ['branch', '-D', branch]);
  }
  await dropSnapshots(repo, branch);
  await git(repo, ['update-ref', '-d', marker]);
}

/**
 * Dónde se guardan los puntos de control: una referencia por foto, fuera de
 * las ramas, para que git no las borre y no salgan en tu lista de ramas.
 */
const CHECKPOINTS = 'refs/chalkteacher/checkpoints';

/** Firma de las fotos: no son commits tuyos y no deben depender de tu configuración. */
const SNAPSHOT_AUTHOR = ['-c', 'user.name=Chalkteacher', '-c', 'user.email=chalkteacher@localhost'];

/**
 * Hace una foto de la carpeta de la tarea tal como está (lo nuevo incluido,
 * sin lo ignorado) y la guarda como punto de control. No toca la rama ni el
 * historial: es un commit suelto con su propia referencia.
 */
export async function snapshot(dir: string, branch: string): Promise<Snapshot> {
  await git(dir, ['add', '-A']);
  const tree = (await git(dir, ['write-tree'])).trim();
  const head = (await git(dir, ['rev-parse', 'HEAD'])).trim();
  const sha = (
    await git(dir, [
      ...SNAPSHOT_AUTHOR,
      'commit-tree',
      tree,
      '-p',
      head,
      '-m',
      `Punto de control de ${branch}`,
    ])
  ).trim();
  await git(dir, ['update-ref', `${CHECKPOINTS}/${branch}/${sha}`, sha]);
  return { sha, tree };
}

/** Los árboles de los puntos de control de esa rama. */
async function snapshotTrees(cwd: string, branch: string): Promise<Set<string>> {
  const out = await git(cwd, ['for-each-ref', '--format=%(tree)', `${CHECKPOINTS}/${branch}/`]);
  return new Set(out.split('\n').filter(Boolean));
}

/**
 * Devuelve la carpeta de la tarea a un punto de control suyo. Si lo que hay
 * ahora no está ya guardado en otro (por ejemplo, porque lo editaste tú), antes
 * hace una foto: volver atrás nunca pierde nada. Devuelve esa foto, o null.
 */
export async function restoreSnapshot(
  dir: string,
  branch: string,
  sha: string,
): Promise<{ saved: Snapshot | null }> {
  if (!existsSync(dir)) throw new Error('No encuentro la carpeta de la tarea.');
  // Solo fotos de esta tarea: nunca un commit cualquiera que llegue de la ventana.
  await git(dir, ['rev-parse', '--verify', '--quiet', `${CHECKPOINTS}/${branch}/${sha}^{commit}`]);
  await git(dir, ['add', '-A']);
  const now = (await git(dir, ['write-tree'])).trim();
  const target = (await git(dir, ['rev-parse', `${sha}^{tree}`])).trim();
  if (now === target) return { saved: null };
  const saved = (await snapshotTrees(dir, branch)).has(now) ? null : await snapshot(dir, branch);
  // Deja índice y carpeta como en la foto: quita lo que no estaba y repone lo que sí.
  await git(dir, ['read-tree', '-u', '--reset', sha]);
  return { saved };
}

/** Borra los puntos de control de una tarea, al aprobarla o descartarla. */
async function dropSnapshots(repo: string, branch: string): Promise<void> {
  const out = await git(repo, ['for-each-ref', '--format=%(refname)', `${CHECKPOINTS}/${branch}/`]);
  for (const ref of out.split('\n').filter(Boolean)) {
    await git(repo, ['update-ref', '-d', ref]);
  }
}

/**
 * Al aprobar: confirma los cambios en la rama de la tarea y quita su carpeta.
 * La rama se queda en tu repositorio para que la fusiones cuando quieras.
 */
export async function commitAndRemove(
  repo: string,
  dir: string,
  message: string,
  expected?: { branch: string; tree: string | undefined },
): Promise<{ commit: string | null; branch: string; base: string | null }> {
  if (!existsSync(dir)) throw new Error('No encuentro la carpeta de la tarea.');
  await git(dir, ['add', '-A']);
  const staged = await git(dir, ['diff', '--cached', '--name-only']);
  const branch = (await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  if (
    expected &&
    (branch !== expected.branch ||
      (expected.tree && (await git(dir, ['write-tree'])).trim() !== expected.tree))
  )
    throw new Error('La entrega cambió. Vuelve a revisar la carpeta antes de aprobar.');
  let commit: string | null = null;
  if (staged.trim()) {
    // Sin ganchos: un alumno podría haber cambiado los de su rama (.husky…) y se ejecutarían aquí.
    await git(dir, ['commit', '--no-verify', '-m', message]);
    commit = (await git(dir, ['rev-parse', 'HEAD'])).trim();
  }
  await git(repo, ['worktree', 'remove', '--force', dir]);
  await dropSnapshots(repo, branch).catch(() => undefined);
  // Sin commit la rama no tiene nada tuyo que fusionar: se borra para no dejar ramas vacías.
  if (!commit) await git(repo, ['branch', '-d', branch]).catch(() => '');
  // La rama en la que estás en tu repositorio: ahí es donde la fusionarías.
  const base = (await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '')).trim();
  return { commit, branch, base: base && base !== 'HEAD' ? base : null };
}
