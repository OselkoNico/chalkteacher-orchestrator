import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { extname, isAbsolute, posix } from 'node:path';
import { promisify } from 'node:util';

/**
 * «Abrir en tu editor» para código. La app mira qué editores de código tienes
 * instalados y la primera vez te deja elegir uno; desde ahí abre siempre ese
 * (se cambia en Ajustes de la escuela). Se lanza sin shell y la ruta es siempre
 * absoluta (empieza por «/»), así que no se puede confundir con una opción.
 * Abrir en un editor nunca ejecuta el archivo, aunque sea un script.
 */

/** Editores conocidos, por su nombre de app en macOS y su comando. */
export const EDITORS = [
  { app: 'Zed', command: 'zed' },
  { app: 'Visual Studio Code', command: 'code' },
  { app: 'Cursor', command: 'cursor' },
  { app: 'Windsurf', command: 'windsurf' },
  { app: 'VSCodium', command: 'codium' },
  { app: 'Sublime Text', command: 'subl' },
  { app: 'WebStorm', command: 'webstorm' },
  { app: 'IntelliJ IDEA', command: 'idea' },
  { app: 'IntelliJ IDEA CE', command: 'idea' },
  { app: 'Nova', command: 'nova' },
  { app: 'BBEdit', command: 'bbedit' },
  { app: 'TextMate', command: 'mate' },
] as const;

/** En el Mac siempre está: el editor de texto por defecto (`open -t`). */
export const TEXT_EDITOR = 'Editor de texto del Mac';

/** Lo que no es texto se abre con su programa de siempre (Vista Previa, etc.). */
const MEDIA =
  /\.(png|jpe?g|gif|webp|avif|heic|bmp|ico|icns|tiff?|pdf|mp3|wav|m4a|mp4|mov|webm|zip|gz|tgz|dmg|pkg|woff2?|ttf|otf|sqlite|db)$/i;

export function isMedia(file: string): boolean {
  return MEDIA.test(extname(file));
}

interface DetectOptions {
  platform?: NodeJS.Platform;
  exists?: (path: string) => boolean;
  home?: string;
  /** El PATH donde buscar los comandos (fuera del Mac). */
  path?: string;
}

/**
 * Los editores instalados, en el orden de la lista. En el Mac busca la app en
 * /Applications y en ~/Applications (sin lanzar nada) y añade al final el
 * editor de texto del sistema; en Linux, el comando en el PATH. En Windows
 * no hay ninguno: allí los comandos son .cmd y piden shell.
 */
export function detectEditors({
  platform = process.platform,
  exists = existsSync,
  home = homedir(),
  path = process.env['PATH'] ?? '',
}: DetectOptions = {}): string[] {
  if (platform === 'darwin') {
    const found = EDITORS.filter((editor) =>
      ['/Applications', posix.join(home, 'Applications')].some((dir) =>
        exists(posix.join(dir, `${editor.app}.app`)),
      ),
    ).map((editor) => editor.app);
    return [...found, TEXT_EDITOR];
  }
  if (platform === 'win32') return [];
  const dirs = path.split(posix.delimiter).filter(Boolean);
  return EDITORS.filter(
    (editor, index) =>
      EDITORS.findIndex((other) => other.command === editor.command) === index &&
      dirs.some((dir) => exists(posix.join(dir, editor.command))),
  ).map((editor) => editor.app);
}

type Run = (command: string, args: string[]) => Promise<unknown>;
const defaultRun: Run = (command, args) => promisify(execFile)(command, args, { timeout: 15_000 });

/** Abre el archivo en ese editor. Devuelve si se pudo. */
export async function openInEditor(
  file: string,
  app: string,
  platform: NodeJS.Platform = process.platform,
  run: Run = defaultRun,
): Promise<boolean> {
  if (!isAbsolute(file)) return false;
  try {
    if (platform === 'darwin') {
      if (app === TEXT_EDITOR) await run('open', ['-t', file]);
      else if (EDITORS.some((editor) => editor.app === app)) await run('open', ['-a', app, file]);
      else return false;
    } else {
      const editor = EDITORS.find((e) => e.app === app);
      if (!editor || platform === 'win32') return false;
      await run(editor.command, [file]);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Qué hacer al abrir código: con tu editor guardado (si sigue instalado),
 * preguntarte cuál (la primera vez o si lo desinstalaste), o nada si no hay
 * editores (entonces quien llama usa el programa por defecto).
 */
export function editorPlan(
  chosen: string | null,
  installed: string[],
): { open: string } | { ask: string[] } | null {
  if (chosen && installed.includes(chosen)) return { open: chosen };
  return installed.length ? { ask: installed } : null;
}
