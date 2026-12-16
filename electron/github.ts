import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { GithubSource } from '../src/core/github';

const run = promisify(execFile);

/** Un repositorio grande puede tardar, pero no para siempre. */
const CLONE_TIMEOUT = 10 * 60_000;

export type CloneResult = { ok: true; path: string } | { ok: false; error: string };

/**
 * Clona el repositorio en `parent/<nombre>` con tus credenciales de git (las
 * de SSH o las que tenga guardadas tu llavero o `gh`). Nunca se queda
 * esperando una contraseña: si git la pidiera, falla y lo dice.
 */
export async function cloneRepo(source: GithubSource, parent: string): Promise<CloneResult> {
  const dest = join(parent, source.name);
  if (existsSync(dest)) {
    return { ok: false, error: `Ya hay una carpeta «${source.name}» ahí: elige otro sitio.` };
  }
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  // Por SSH, sin preguntas: ni contraseña de la clave ni «¿confías en este servidor?».
  env.GIT_SSH_COMMAND ??= 'ssh -o BatchMode=yes';
  try {
    await run('git', ['clone', '--', source.url, dest], {
      cwd: parent,
      env,
      timeout: CLONE_TIMEOUT,
      maxBuffer: 1024 * 1024,
    });
    return { ok: true, path: dest };
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr ?? '';
    return { ok: false, error: cloneError(stderr) };
  }
}

/** El fallo de git, en una frase que se entienda. */
export function cloneError(stderr: string): string {
  if (
    /Permission denied|Authentication failed|could not read Username|terminal prompts disabled/i.test(
      stderr,
    )
  ) {
    return 'GitHub no te deja entrar a ese repositorio: revisa tu clave SSH o inicia sesión con `gh auth login`.';
  }
  if (/not found|does not exist/i.test(stderr)) {
    return 'No encuentro ese repositorio en GitHub (o es privado y no tienes acceso).';
  }
  if (/Could not resolve host|unable to access/i.test(stderr)) {
    return 'No hay conexión con GitHub ahora mismo.';
  }
  const last = stderr.trim().split('\n').at(-1)?.slice(0, 200);
  return last ? `No se pudo clonar: ${last}` : 'No se pudo clonar el repositorio.';
}
