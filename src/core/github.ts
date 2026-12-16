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
