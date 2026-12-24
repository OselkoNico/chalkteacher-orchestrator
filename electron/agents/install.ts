import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { splitCommand } from '../../src/core/blacklist';
import type { PermissionRequest } from '../../src/core/permissions';

/**
 * Si una orden de instalar instala justo lo que ya pide tu proyecto. Instalar
 * ejecuta programas (los del proyecto y los de sus dependencias), así que solo
 * puede aprobarse sola si el alumno no ha cambiado qué se instala ni qué se
 * ejecuta. Se compara el contenido de los archivos con el último commit de la
 * rama, que solo hace la app; ante cualquier duda, te pregunta.
 */

const run = promisify(execFile);

/** Lo que decide qué se instala y con qué configuración. */
const MANIFEST =
  /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|yarn\.lock|bun\.lockb?|bunfig\.toml|\.npmrc|\.yarnrc(\.yml)?|\.pnpmfile\.[cm]?js|[^/]+\.gypi?)$|(^|\/)(\.yarn|patches)\//i;
/** Scripts del proyecto que se ejecutan solos al instalar. */
const LIFECYCLE = [
  'preinstall',
  'install',
  'postinstall',
  'prepublish',
  'preprepare',
  'prepare',
  'postprepare',
  'dependencies',
  'pnpm:devPreinstall',
];
/** Opciones que no cambian de dónde se instala ni dónde se escribe. */
const PLAIN_OPTION =
  /^(--(ignore-scripts|no-audit|no-fund|frozen-lockfile|immutable|prefer-offline|offline|legacy-peer-deps|silent|quiet|verbose|no-progress|production|loglevel=\w+|include=(dev|optional|peer)|omit=(dev|optional|peer))|-s|-q)$/;

/** La orden, si es instalar lo del proyecto sin nada raro; si no, null. */
function plainInstall(command: string): { clean: boolean; scripts: boolean } | null {
  if (/[`$&|;<>\n\\*?{}~()'"]/.test(command)) return null;
  const [words, ...more] = splitCommand(command);
  if (!words || more.length > 0) return null;
  const [program = '', ...args] = words;
  const options = args.filter((a) => a.startsWith('-'));
  const [sub, ...packages] = args.filter((a) => !a.startsWith('-'));
  if (packages.length > 0 || !options.every((o) => PLAIN_OPTION.test(o))) return null;
  const known =
    program === 'npm'
      ? ['ci', 'install', 'i']
      : program === 'pnpm' || program === 'bun'
        ? ['install', 'i']
        : program === 'yarn'
          ? [undefined, 'install']
          : [];
  if (!known.includes(sub)) return null;
  // `npm ci` borra node_modules antes: nada de lo que hubiera ahí se ejecuta.
  return { clean: sub === 'ci', scripts: !options.includes('--ignore-scripts') };
}

export async function installsAsCommitted(command: string, cwd: string): Promise<boolean> {
  const install = plainInstall(command);
  if (!install) return false;
  try {
    const root = (await git(cwd, 'rev-parse', '--show-toplevel')).trim();
    const committed = parseTree(await git(root, 'ls-tree', '-r', '-z', '--full-tree', 'HEAD'));
    // Git da la ruta real; la nuestra puede pasar por un enlace (en macOS, /var).
    const home = relative(root, await realpath(cwd))
      .split(sep)
      .join('/');
    if (!committed.has(home ? `${home}/package.json` : 'package.json')) return false;

    const present = await git(
      root,
      ...['ls-files', '-z', '--cached', '--others', '--', '.'],
      ':(exclude,glob)**/node_modules/**',
    );
    // Sus fichas (.chalkteacher/T1.md) las escribe él y no las ejecuta nadie.
    const added = present
      .split('\0')
      .filter((p) => p && !committed.has(p) && !/^\.chalkteacher\/[^/]+\.md$/.test(p));
    if (added.some((p) => MANIFEST.test(p))) return false;

    const manifests = [...committed].filter(([p]) => MANIFEST.test(p));
    if (!(await allSame(root, manifests))) return false;
    if (!install.scripts || !(await runsOwnCode(root, manifests))) return true;

    // El proyecto ejecuta algo suyo al instalar: entonces no puede haber cambiado nada.
    if (added.length > 0) return false;
    if (!install.clean && (await exists(join(cwd, 'node_modules')))) return false;
    return await allSame(root, [...committed]);
  } catch {
    return false;
  }
}

/** Añade a la petición lo que la app ha comprobado; nunca vale lo que traiga de fuera. */
export async function withInstallCheck(
  request: PermissionRequest,
  cwd: string,
  command = request.command,
): Promise<PermissionRequest> {
  const rest = { ...request };
  delete rest.trustedInstall;
  if (request.tool !== 'Bash' || !(await installsAsCommitted(command, cwd))) {
    const changed = plainInstall(command)
      ? ' (revísalo: puede no ser lo que pide tu proyecto)'
      : '';
    return { ...rest, what: `${rest.what.slice(0, 300 - changed.length)}${changed}` };
  }
  return { ...rest, trustedInstall: true };
}

interface Entry {
  mode: string;
  hash: string;
}

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run(
    'git',
    ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args],
    { cwd, maxBuffer: 100 * 1024 * 1024, timeout: 60_000 },
  );
  return stdout;
}

function parseTree(out: string): Map<string, Entry> {
  const files = new Map<string, Entry>();
  for (const line of out.split('\0')) {
    const match = /^(\d+) \w+ ([0-9a-f]+)\t(.+)$/s.exec(line);
    if (match) files.set(match[3] ?? '', { mode: match[1] ?? '', hash: match[2] ?? '' });
  }
  return files;
}

/** Si esos archivos están en la carpeta igual que en el commit, byte a byte. */
async function allSame(root: string, files: [string, Entry][]): Promise<boolean> {
  for (const [path, { mode, hash }] of files) {
    // Enlaces y submódulos: no se siguen, así que no se sabe.
    if (!mode.startsWith('100')) return false;
    const full = join(root, path);
    if (!(await lstat(full)).isFile()) return false;
    const content = await readFile(full);
    const now = createHash(hash.length === 64 ? 'sha256' : 'sha1')
      .update(`blob ${content.length}\0`)
      .update(content)
      .digest('hex');
    if (now !== hash) return false;
  }
  return true;
}

/** Si instalar ejecuta código que vive en el propio repositorio. */
async function runsOwnCode(root: string, manifests: [string, Entry][]): Promise<boolean> {
  for (const [path] of manifests) {
    if (/\.gypi?$/i.test(path)) return true;
    if (/(^|\/)\.pnpmfile\.[cm]?js$/i.test(path)) return true;
    if (!/(^|\/)package\.json$/i.test(path)) continue;
    const text = await readFile(join(root, path), 'utf8');
    if (/"(file|link|portal|patch):/.test(text)) return true;
    const { scripts } = JSON.parse(text) as { scripts?: Record<string, unknown> };
    if (scripts && LIFECYCLE.some((name) => Object.hasOwn(scripts, name))) return true;
  }
  return false;
}

async function exists(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    () => false,
  );
}
