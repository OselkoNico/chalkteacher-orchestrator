import { execFile } from 'node:child_process';
import { accessSync, constants, readFileSync, statSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import { promisify } from 'node:util';

/**
 * Encontrar y lanzar programas sin shell, también en Windows. Allí los CLI
 * instalados con npm son un `.cmd`, que solo sabe abrir cmd.exe, y pasarle
 * argumentos a cmd.exe es peligroso (los interpreta). Por eso se lee qué
 * programa lanza ese `.cmd` y se lanza directamente, con los argumentos tal cual.
 */

const execFileAsync = promisify(execFile);

/** `execFile` como promesa y sin que en Windows se abra una consola por cada orden. */
export const run = ((file: string, args: string[], options?: object) =>
  execFileAsync(file, args, { windowsHide: true, ...options })) as typeof execFileAsync;

/**
 * Windows busca un programa primero en la carpeta de trabajo: un `git.exe`
 * metido en un proyecto se ejecutaría en lugar del tuyo. Con esto no se mira ahí.
 */
export function ignoreProgramsInFolder(platform: NodeJS.Platform = process.platform): void {
  if (platform === 'win32') process.env['NoDefaultCurrentDirectoryInExePath'] = '1';
}

export interface Lookup {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  /** Si es un archivo (y, fuera de Windows, si se puede ejecutar). */
  exists?: (path: string) => boolean;
  read?: (path: string) => string;
}

function isProgram(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    if (process.platform !== 'win32') accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Donde se instalan los CLI en Windows, por si la app se abrió antes de que estuvieran en el PATH. */
function windowsFolders(env: NodeJS.ProcessEnv): string[] {
  const inside = (base: string | undefined, ...rest: string[]) =>
    base ? [win32.join(base, ...rest)] : [];
  return [
    ...inside(env['USERPROFILE'], '.local', 'bin'),
    ...inside(env['APPDATA'], 'npm'),
    ...inside(env['LOCALAPPDATA'], 'Microsoft', 'WinGet', 'Links'),
  ];
}

/** La ruta completa de un programa de tu PATH, como `which`. null si no está. */
export function findCommand(name: string, lookup: Lookup = {}): string | null {
  const { platform = process.platform, env = process.env, exists = isProgram } = lookup;
  const windows = platform === 'win32';
  const { delimiter, isAbsolute, join } = windows ? win32 : posix;
  const dirs = (env['PATH'] ?? env['Path'] ?? '')
    .split(delimiter)
    .map((dir) => (windows ? dir.replace(/^"(.*)"$/, '$1') : dir))
    // Una carpeta relativa dependería de dónde se lance: no se mira.
    .filter((dir) => isAbsolute(dir));
  const names = windows && !/\.(exe|cmd)$/i.test(name) ? [`${name}.exe`, `${name}.cmd`] : [name];
  for (const dir of [...dirs, ...(windows ? windowsFolders(env) : [])]) {
    for (const file of names) if (exists(join(dir, file))) return join(dir, file);
  }
  return null;
}

/** El programa que lanza un `.cmd` de npm: `"%dp0%\node_modules\…\codex.js" %*`. */
export function shimTarget(shim: string, text: string): string | null {
  const target = /"%(?:~dp0|dp0%)\\?([^"%]+\.(?:js|cjs|mjs|exe))"\s+%\*/i.exec(text)?.[1];
  return target ? win32.join(win32.dirname(shim), target) : null;
}

/**
 * Con qué se lanza de verdad `command`. Fuera de Windows, tal cual. En Windows,
 * con su ruta completa y sin pasar por cmd.exe; null si no se encuentra.
 */
export function launchable(
  command: string,
  args: readonly string[],
  lookup: Lookup = {},
): { command: string; args: string[] } | null {
  const { platform = process.platform, exists = isProgram } = lookup;
  if (platform !== 'win32') return { command, args: [...args] };
  const found = win32.isAbsolute(command)
    ? exists(command)
      ? command
      : null
    : findCommand(command, lookup);
  if (!found) return null;
  if (!/\.cmd$/i.test(found)) return { command: found, args: [...args] };

  const dir = win32.dirname(found);
  const beside = win32.join(dir, 'node.exe');
  const node = () => (exists(beside) ? beside : findCommand('node.exe', lookup));
  const script = (file: string) => {
    const program = node();
    return program ? { command: program, args: [file, ...args] } : null;
  };
  // El `npm.cmd` de Node no es como los que crea npm: su programa está siempre aquí.
  const npm = win32.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (/^npm\.cmd$/i.test(win32.basename(found)) && exists(npm)) return script(npm);

  let target: string | null;
  try {
    target = shimTarget(found, (lookup.read ?? ((path) => readFileSync(path, 'utf8')))(found));
  } catch {
    return null;
  }
  if (!target || !exists(target)) return null;
  return /\.exe$/i.test(target) ? { command: target, args: [...args] } : script(target);
}

/** Lanza un programa que puede ser un `.cmd` de npm (los CLI, npm) y espera su salida. */
export async function runCommand(
  command: string,
  args: readonly string[],
  options: { timeout?: number; maxBuffer?: number; env?: NodeJS.ProcessEnv; cwd?: string } = {},
): Promise<{ stdout: string; stderr: string }> {
  const real = launchable(command, args);
  if (!real) throw Object.assign(new Error(`${command}: ENOENT`), { code: 'ENOENT' });
  return run(real.command, real.args, { ...options, encoding: 'utf8' });
}
