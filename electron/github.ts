import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import {
  GithubRepoSchema,
  type GithubAccount,
  type GithubRepo,
  type GithubSource,
} from '../src/core/github';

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
    // Si esa carpeta ya es este mismo repositorio, se abre sin clonar otra vez.
    if (await sameRepo(dest, source)) return { ok: true, path: dest };
    return { ok: false, error: `Ya hay una carpeta «${source.name}» ahí: elige otro sitio.` };
  }
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  // Por SSH, sin preguntas: ni contraseña de la clave ni «¿confías en este servidor?».
  env.GIT_SSH_COMMAND ??= 'ssh -o BatchMode=yes';
  try {
    // Por https, después de tus credenciales de siempre se prueban las de `gh`.
    const viaGh = source.url.startsWith('https://')
      ? ['-c', 'credential.https://github.com.helper=!gh auth git-credential']
      : [];
    await run('git', [...viaGh, 'clone', '--', source.url, dest], {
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

/** ¿La carpeta es un clon de ese repositorio? Mira su remoto origin. */
async function sameRepo(dir: string, source: GithubSource): Promise<boolean> {
  try {
    const { stdout } = await run('git', ['-C', dir, 'remote', 'get-url', 'origin'], {
      timeout: 10_000,
    });
    const wanted = `${source.owner}/${source.name}`.toLowerCase();
    return stdout
      .trim()
      .toLowerCase()
      .replace(/\.git$/, '')
      .endsWith(wanted);
  } catch {
    return false;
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

/** La página de repos que se pide a GitHub (los tuyos, de tus organizaciones y donde colaboras). */
const REPOS_PATH =
  'user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member';

/**
 * Tu cuenta de GitHub a través de `gh`, que ya tiene tu sesión: la app no
 * guarda ningún token. Sin `gh` o sin sesión, lo dice para que la inicies.
 */
export async function githubAccount(
  gh: (args: string[]) => Promise<string> = runGh,
): Promise<GithubAccount> {
  let login: string;
  try {
    login = (await gh(['api', 'user', '--jq', '.login'])).trim();
  } catch (error) {
    const code = (error as { code?: string }).code;
    return { connected: false, reason: code === 'ENOENT' ? 'sin-gh' : 'sin-sesion' };
  }
  try {
    const repos: GithubRepo[] = [];
    for (let page = 1; page <= 5; page += 1) {
      const raw = await gh(['api', `${REPOS_PATH}&page=${page}`]);
      const list = z.array(z.unknown()).parse(JSON.parse(raw));
      for (const item of list) {
        const repo = toRepo(item);
        if (repo) repos.push(repo);
      }
      if (list.length < 100) break;
    }
    return { connected: true, login: login.slice(0, 39), repos };
  } catch {
    return { connected: false, reason: 'error' };
  }
}

function toRepo(item: unknown): GithubRepo | null {
  const raw = item as Record<string, unknown>;
  const parsed = GithubRepoSchema.safeParse({
    fullName: raw.full_name,
    private: raw.private,
    description: typeof raw.description === 'string' ? raw.description.slice(0, 300) : null,
    updatedAt: raw.updated_at,
  });
  return parsed.success ? parsed.data : null;
}

async function runGh(args: string[]): Promise<string> {
  const { stdout } = await run('gh', args, {
    env: { ...process.env, GH_PROMPT_DISABLED: '1' },
    timeout: 30_000,
    maxBuffer: 20 * 1024 * 1024,
  });
  return stdout;
}
