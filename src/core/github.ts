import { z } from 'zod';

/**
 * Conectar un repositorio de GitHub: la app lo clona en una carpeta tuya y a
 * partir de ahí es un proyecto como cualquier otro (los alumnos trabajan en
 * worktrees locales y tú decides cuándo subir). Se acepta lo que copiarías de
 * la página del repositorio: `dueño/nombre`, la dirección https o la de SSH
 * (también con un alias de tu ~/.ssh/config, como `git@github.com-personal:…`).
 */

export interface GithubSource {
  owner: string;
  name: string;
  /** La dirección que se pasa a `git clone`, ya comprobada. */
  url: string;
}

/** Los nombres que GitHub admite para usuarios, organizaciones y repositorios. */
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;
/** Alias de SSH: github.com o github.com-algo (como en ~/.ssh/config). */
const SSH_HOST = /^github\.com(?:-[A-Za-z0-9_-]{1,40})?$/;

/**
 * Lee lo que has pegado. Devuelve null si no es un repositorio de GitHub
 * válido: así nunca llega a git nada que pueda tomarse por una opción.
 */
export function parseGithubSource(input: string): GithubSource | null {
  const text = input.trim();
  if (text.length === 0 || text.length > 300 || /\s/.test(text)) return null;

  const pick = (owner: string, rawName: string, url: (name: string) => string) => {
    const name = rawName.replace(/\.git$/, '');
    if (!OWNER.test(owner) || !NAME.test(name) || name === '.' || name === '..') return null;
    return { owner, name, url: url(name) };
  };

  const ssh = /^git@([^:/]+):([^/]+)\/([^/]+?)\/?$/.exec(text);
  if (ssh) {
    const [, host = '', owner = '', name = ''] = ssh;
    if (!SSH_HOST.test(host)) return null;
    return pick(owner, name, (n) => `git@${host}:${owner}/${n}.git`);
  }

  const https = /^(?:https:\/\/)?(?:www\.)?github\.com\/([^/]+)\/([^/?#]+?)(?:\/.*)?$/.exec(text);
  if (https) {
    const [, owner = '', name = ''] = https;
    return pick(owner, name, (n) => `https://github.com/${owner}/${n}.git`);
  }

  const short = /^([^/]+)\/([^/]+)$/.exec(text);
  if (short) {
    const [, owner = '', name = ''] = short;
    return pick(owner, name, (n) => `https://github.com/${owner}/${n}.git`);
  }
  return null;
}

/**
 * El `dueño/nombre` de un remoto de GitHub, para publicar y abrir la PR. Mira la
 * dirección entera que tiene git (https sin credenciales, o SSH con `github.com`
 * o un alias suyo); null si es otra cosa o hay más de un destino.
 */
export function githubRemoteRepo(remote: string): string | null {
  const match = /^(?:https:\/\/github\.com\/|git@([^:/\s]+):)([^/\s]+)\/([^/\s]+?)(?:\.git)?$/.exec(
    remote,
  );
  if (!match) return null;
  const [, host, owner = '', name = ''] = match;
  if (host !== undefined && !SSH_HOST.test(host)) return null;
  if (!OWNER.test(owner) || !NAME.test(name) || name === '.' || name === '..') return null;
  return `${owner}/${name}`;
}

/** Un repositorio de tu cuenta, tal como lo cuenta `gh`. */
export const GithubRepoSchema = z.object({
  fullName: z.string().regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/),
  private: z.boolean(),
  description: z.string().max(300).nullable(),
  updatedAt: z.string().max(40),
});
export type GithubRepo = z.infer<typeof GithubRepoSchema>;

/** Tu cuenta de GitHub vista con `gh`: conectada (con tus repos) o no. */
export const GithubAccountSchema = z.union([
  z.object({
    connected: z.literal(true),
    login: z.string().max(39),
    repos: z.array(GithubRepoSchema).max(500),
  }),
  z.object({ connected: z.literal(false), reason: z.enum(['sin-gh', 'sin-sesion', 'error']) }),
]);
export type GithubAccount = z.infer<typeof GithubAccountSchema>;

/** Los repos que encajan con lo que buscas, los más recientes primero. */
export function filterRepos(repos: readonly GithubRepo[], query: string, max = 8): GithubRepo[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return repos
    .filter((repo) =>
      words.every(
        (w) =>
          repo.fullName.toLowerCase().includes(w) ||
          (repo.description ?? '').toLowerCase().includes(w),
      ),
    )
    .slice(0, max);
}
