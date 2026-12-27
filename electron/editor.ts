import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { extname, isAbsolute, posix, win32 } from 'node:path';
import { run as runProgram } from './command';

/**
 * «Abrir en tu editor» para código. La app mira qué editores de código tienes
 * instalados y la primera vez te deja elegir uno; desde ahí abre siempre ese
 * (se cambia en Ajustes de la escuela). Se lanza sin shell y la ruta es siempre
 * absoluta (empieza por «/» o por su disco), así que no se puede confundir con una opción.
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

/** Lo mismo en Windows: el Bloc de notas. */
export const NOTEPAD = 'Notepad';

/** Dónde se instala cada editor en Windows, dentro de tus programas o de los de todos. */
const WINDOWS_EDITORS: Partial<Record<(typeof EDITORS)[number]['app'], string>> = {
  Zed: 'Zed\\Zed.exe',
  'Visual Studio Code': 'Microsoft VS Code\\Code.exe',
  Cursor: 'cursor\\Cursor.exe',
  Windsurf: 'Windsurf\\Windsurf.exe',
  VSCodium: 'VSCodium\\VSCodium.exe',
  'Sublime Text': 'Sublime Text\\sublime_text.exe',
};

/** Lo que no es texto se abre con su programa de siempre (Vista Previa, etc.). */
const MEDIA =
  /\.(png|jpe?g|gif|webp|avif|heic|bmp|ico|icns|tiff?|pdf|mp3|wav|m4a|mp4|mov|webm|zip|gz|tgz|dmg|pkg|woff2?|ttf|otf|sqlite|db)$/i;

export function isMedia(file: string): boolean {
  return MEDIA.test(extname(file));
}

/** Lo que el sistema ejecutaría al abrirlo con doble clic. */
const RUNNABLE =
  /\.(app|command|tool|sh|zsh|bash|csh|fish|pkg|mpkg|dmg|exe|bat|cmd|ps1|scpt|applescript|workflow|terminal|jar|webloc|inetloc|fileloc|url|desktop|py|pyw|rb|pl)$/i;
/** Y lo que además ejecuta Windows, que abre hasta los .js como programas. */
const RUNNABLE_ON_WINDOWS =
  /\.(js|jse|vbs|vbe|wsf|wsh|hta|com|scr|pif|cpl|msi|msp|msix|appx|msc|reg|lnk|chm|psm1|psd1|application|appref-ms|settingcontent-ms|library-ms|diagcab|gadget)$/i;

export function isRunnable(file: string, platform: NodeJS.Platform = process.platform): boolean {
  return RUNNABLE.test(file) || (platform === 'win32' && RUNNABLE_ON_WINDOWS.test(file));
}

interface DetectOptions {
  platform?: NodeJS.Platform;
  exists?: (path: string) => boolean;
  home?: string;
  /** El PATH donde buscar los comandos (en Linux). */
  path?: string;
  /** Las variables que dicen dónde están los programas (en Windows). */
  env?: NodeJS.ProcessEnv;
}

/** El programa de un editor en Windows. Se lanza él, no su comando, que es un `.cmd`. */
function windowsEditor(
  app: string,
  { exists = existsSync, env = process.env }: DetectOptions = {},
): string | null {
  if (app === NOTEPAD) {
    return win32.join(env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'notepad.exe');
  }
  const program = WINDOWS_EDITORS[app as keyof typeof WINDOWS_EDITORS];
  if (!program) return null;
  const { LOCALAPPDATA: local, ProgramFiles: all } = env;
  const dirs = [local && win32.join(local, 'Programs'), all].filter((dir) => dir !== undefined);
  return dirs.map((dir) => win32.join(dir, program)).find((path) => exists(path)) ?? null;
}

/**
 * Los editores instalados, en el orden de la lista. En el Mac busca la app en
 * /Applications y en ~/Applications (sin lanzar nada) y añade al final el
 * editor de texto del sistema; en Linux, el comando en el PATH; en Windows,
 * el programa en su carpeta de siempre, y al final el Bloc de notas.
 */
export function detectEditors({
  platform = process.platform,
  exists = existsSync,
  home = homedir(),
  path = process.env['PATH'] ?? '',
  env = process.env,
}: DetectOptions = {}): string[] {
  if (platform === 'darwin') {
    const found = EDITORS.filter((editor) =>
      ['/Applications', posix.join(home, 'Applications')].some((dir) =>
        exists(posix.join(dir, `${editor.app}.app`)),
      ),
    ).map((editor) => editor.app);
    return [...found, TEXT_EDITOR];
  }
  if (platform === 'win32') {
    const found = EDITORS.filter((editor) => windowsEditor(editor.app, { exists, env }));
    return [...found.map((editor) => editor.app), NOTEPAD];
  }
  const dirs = path.split(posix.delimiter).filter(Boolean);
  return EDITORS.filter(
    (editor, index) =>
      EDITORS.findIndex((other) => other.command === editor.command) === index &&
      dirs.some((dir) => exists(posix.join(dir, editor.command))),
  ).map((editor) => editor.app);
}

type Run = (command: string, args: string[]) => Promise<unknown>;
const defaultRun: Run = (command, args) =>
  process.platform === 'win32'
    ? launch(command, args)
    : runProgram(command, args, { timeout: 15_000 });

/** En Windows se lanza el editor mismo, que sigue abierto: basta con que arranque. */
function launch(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    child.on('error', reject);
    child.on('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

/** Abre el archivo en ese editor. Devuelve si se pudo. */
export async function openInEditor(
  file: string,
  app: string,
  platform: NodeJS.Platform = process.platform,
  run: Run = defaultRun,
  options: DetectOptions = {},
): Promise<boolean> {
  if (!isAbsolute(file)) return false;
  try {
    if (platform === 'darwin') {
      if (app === TEXT_EDITOR) await run('open', ['-t', file]);
      else if (EDITORS.some((editor) => editor.app === app)) await run('open', ['-a', app, file]);
      else return false;
    } else if (platform === 'win32') {
      const program = windowsEditor(app, options);
      if (!program) return false;
      await run(program, [file]);
    } else {
      const editor = EDITORS.find((e) => e.app === app);
      if (!editor) return false;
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
