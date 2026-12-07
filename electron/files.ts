import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { promisify } from 'node:util';
import {
  isSafeRelativePath,
  MAX_EDITABLE_BYTES,
  type FileReadResult,
  type FileWriteResult,
} from '../src/core/files';

/**
 * Leer y guardar un archivo del proyecto desde la columna central. Todo pasa
 * por aquí, en el proceso principal: la ventana solo manda una ruta relativa.
 *
 * Defensas, de fuera adentro:
 * 1. La ruta es relativa, sin «..» ni .git (lo comprueba el esquema Zod y otra vez aquí).
 * 2. Con los enlaces resueltos, el archivo sigue dentro de la carpeta raíz.
 * 3. Solo archivos normales que ya existen: no se crean ni se borran archivos.
 * 4. Al escribir, O_NOFOLLOW: si alguien cambia el archivo por un enlace, falla.
 * 5. Se guarda solo si el contenido en disco es el mismo que se leyó (huella sha256),
 *    para no pisar lo que haya escrito un alumno o tu editor mientras tanto.
 */

const run = promisify(execFile);

export function fingerprint(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

/** La ruta absoluta del archivo, solo si de verdad queda dentro de root. */
async function resolveInside(root: string, path: string): Promise<string | null> {
  if (!isSafeRelativePath(path)) return null;
  let realRoot: string;
  let realFile: string;
  try {
    realRoot = await realpath(root);
    realFile = await realpath(join(realRoot, path));
  } catch {
    return null;
  }
  const rel = relative(realRoot, realFile);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
  // Tampoco a través de un enlace que acabe dentro de .git.
  if (rel.split(/[\\/]/).includes('.git')) return null;
  return realFile;
}

/** Un archivo con un byte nulo al principio se trata como binario. */
function looksBinary(buffer: Buffer): boolean {
  return buffer.subarray(0, 8000).includes(0);
}

/** Cómo está el archivo en el último commit (HEAD), o null si es nuevo. */
async function committedVersion(root: string, path: string): Promise<string | null> {
  try {
    const { stdout } = await run('git', ['show', `HEAD:${path}`], {
      cwd: root,
      maxBuffer: MAX_EDITABLE_BYTES * 2,
      timeout: 20_000,
      encoding: 'buffer',
    });
    return looksBinary(stdout) ? null : stdout.toString('utf8');
  } catch {
    return null;
  }
}

/**
 * Lee un archivo de texto de root. readOnly dice por qué no se podría
 * guardar (o null si se puede).
 */
export async function readProjectFile(
  root: string,
  path: string,
  readOnly: string | null = null,
): Promise<FileReadResult> {
  const file = await resolveInside(root, path);
  if (!file) {
    return {
      kind: 'no_editable',
      reason: 'Ese archivo no existe en el proyecto (puede que se haya borrado o movido).',
      missing: true,
    };
  }
  const info = await stat(file);
  if (!info.isFile()) return { kind: 'no_editable', reason: 'No es un archivo.' };
  if (info.size > MAX_EDITABLE_BYTES) {
    return { kind: 'no_editable', reason: 'Pasa de 1 MB: ábrelo con su programa.' };
  }
  const buffer = await readFile(file);
  if (looksBinary(buffer)) {
    return { kind: 'no_editable', reason: 'Es un archivo binario: ábrelo con su programa.' };
  }
  return {
    kind: 'texto',
    content: buffer.toString('utf8'),
    original: await committedVersion(root, path),
    version: fingerprint(buffer),
    readOnly,
  };
}

async function git(root: string, args: string[]): Promise<string> {
  const { stdout } = await run('git', args, {
    cwd: root,
    maxBuffer: MAX_EDITABLE_BYTES * 2,
    timeout: 20_000,
  });
  return stdout;
}

/**
 * Los cambios de una tarea ya aprobada: su rama tiene el commit y la carpeta ya
 * no existe. Se compara con donde se separó de tu rama actual. Si la rama ya
 * está fusionada (no queda nada que comparar), se lee tu copia de trabajo.
 */
export async function readBranchFile(
  repo: string,
  branch: string,
  path: string,
): Promise<FileReadResult> {
  if (!isSafeRelativePath(path)) {
    return { kind: 'no_editable', reason: 'Ese archivo no está en el proyecto.' };
  }
  let tip: string;
  let base: string;
  try {
    tip = (await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])).trim();
    base = (await git(repo, ['merge-base', 'HEAD', tip])).trim();
  } catch {
    return {
      kind: 'no_editable',
      reason: `La carpeta de la tarea ya no existe y no encuentro la rama ${branch}.`,
    };
  }
  if (tip === base) return readProjectFile(repo, path);
  const show = async (rev: string) => {
    try {
      const text = await git(repo, ['show', `${rev}:${path}`]);
      return text.includes('\0') ? null : text;
    } catch {
      return null;
    }
  };
  const content = await show(tip);
  if (content === null) {
    return { kind: 'no_editable', reason: `En la rama ${branch} este archivo no existe.` };
  }
  return {
    kind: 'texto',
    content,
    original: await show(base),
    version: fingerprint(content),
    readOnly: `Ya aprobada: está confirmada en la rama ${branch}. Fusiónala para editarla en tu copia.`,
  };
}

/** Guarda el archivo solo si sigue como cuando se leyó. */
export async function writeProjectFile(
  root: string,
  path: string,
  content: string,
  version: string,
): Promise<FileWriteResult> {
  if (Buffer.byteLength(content, 'utf8') > MAX_EDITABLE_BYTES) {
    return { ok: false, error: 'El archivo pasa de 1 MB.' };
  }
  const file = await resolveInside(root, path);
  if (!file) return { ok: false, error: 'Ese archivo no está en el proyecto.' };
  const info = await stat(file);
  if (!info.isFile()) return { ok: false, error: 'No es un archivo.' };
  if (fingerprint(await readFile(file)) !== version) {
    return {
      ok: false,
      error: 'El archivo ha cambiado en disco desde que lo abriste. Recárgalo antes de guardar.',
    };
  }
  const handle = await open(file, constants.O_WRONLY | constants.O_TRUNC | constants.O_NOFOLLOW);
  try {
    await handle.writeFile(content, 'utf8');
  } finally {
    await handle.close();
  }
  return { ok: true, version: fingerprint(Buffer.from(content, 'utf8')) };
}

/** Archivos con cambios en tu copia de trabajo (sin confirmar), según git. */
export async function changedFiles(root: string): Promise<string[]> {
  try {
    const { stdout } = await run(
      'git',
      ['status', '--porcelain=v1', '-z', '--untracked-files=all'],
      { cwd: root, maxBuffer: 10 * 1024 * 1024, timeout: 20_000 },
    );
    const out: string[] = [];
    const records = stdout.split('\0');
    for (let i = 0; i < records.length && out.length < 2000; i++) {
      const record = records[i] ?? '';
      if (record.length < 4) continue;
      const status = record.slice(0, 2);
      out.push(record.slice(3));
      // En un renombrado viene detrás la ruta antigua: se salta.
      if (status.includes('R') || status.includes('C')) i++;
    }
    return out;
  } catch {
    return [];
  }
}
