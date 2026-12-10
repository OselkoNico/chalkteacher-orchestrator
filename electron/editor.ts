import { execFile } from 'node:child_process';
import { extname, isAbsolute } from 'node:path';
import { promisify } from 'node:util';

/**
 * «Abrir con su programa» para código: busca un editor de código instalado
 * (Zed primero, que es el que usa Osel; VS Code después) y abre el archivo ahí. Se lanza sin shell y la ruta es
 * siempre absoluta (empieza por «/»), así que no se puede confundir con una opción. Abrir en
 * un editor nunca ejecuta el archivo, aunque sea un script.
 */

/** Editores que se prueban en orden, por su nombre de app en macOS y su comando. */
export const EDITORS = [
  { app: 'Zed', command: 'zed' },
  { app: 'Visual Studio Code', command: 'code' },
  { app: 'Cursor', command: 'cursor' },
  { app: 'Windsurf', command: 'windsurf' },
  { app: 'VSCodium', command: 'codium' },
  { app: 'Sublime Text', command: 'subl' },
] as const;

/** Lo que no es texto se abre con su programa de siempre (Vista Previa, etc.). */
const MEDIA =
  /\.(png|jpe?g|gif|webp|avif|heic|bmp|ico|icns|tiff?|pdf|mp3|wav|m4a|mp4|mov|webm|zip|gz|tgz|dmg|pkg|woff2?|ttf|otf|sqlite|db)$/i;

export function isMedia(file: string): boolean {
  return MEDIA.test(extname(file));
}

type Run = (command: string, args: string[]) => Promise<unknown>;
const defaultRun: Run = (command, args) => promisify(execFile)(command, args, { timeout: 15_000 });

/**
 * Abre el archivo en el primer editor de código que haya. Devuelve su nombre,
 * o null si no hay ninguno (entonces quien llama usa el programa por defecto).
 */
export async function openInCodeEditor(
  file: string,
  platform: NodeJS.Platform = process.platform,
  run: Run = defaultRun,
): Promise<string | null> {
  if (!isAbsolute(file)) return null;
  for (const editor of EDITORS) {
    try {
      if (platform === 'darwin') await run('open', ['-a', editor.app, file]);
      else if (platform === 'win32')
        continue; // En Windows los comandos son .cmd y piden shell.
      else await run(editor.command, [file]);
      return editor.app;
    } catch {
      // No está instalado: el siguiente.
    }
  }
  if (platform === 'darwin') {
    // Sin ninguno, el editor de texto por defecto del Mac.
    try {
      await run('open', ['-t', file]);
      return 'tu editor de texto';
    } catch {
      return null;
    }
  }
  return null;
}
