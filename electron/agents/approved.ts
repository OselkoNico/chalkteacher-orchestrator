import { execFile } from 'node:child_process';
import { judgeCommand, splitCommand } from '../../src/core/blacklist';
import { windowsCommands } from '../../src/core/windowsShell';
import { launchable } from '../command';
import { contextFor } from './guard';
import { texts } from '../language';

/**
 * Lo que apruebas al final de un turno (la línea PERMISO) lo ejecuta la app,
 * no el alumno: exactamente esa orden, sin shell, en su carpeta y con red solo
 * para ella. Luego el alumno sigue su sesión sabiendo cómo fue, pero sin red
 * ni permisos nuevos. Así aprobar `npm ci` no le abre la puerta a un `git push`.
 */

export interface ApprovedOutcome {
  ok: boolean;
  /** El final de lo que escribió la orden, para contárselo al alumno. */
  output: string;
}

const TIMEOUT = 10 * 60_000;
const TAIL = 3000;

/** Las palabras de la orden si es una sola orden simple y la lista negra la deja; si no, por qué no. */
export function approvedArgv(
  command: string,
  cwd: string,
  windows = process.platform === 'win32',
): string[] | string {
  if (/[$`><*?{}~]/.test(command)) {
    return 'Solo ejecuto órdenes simples: sin variables, redirecciones ni comodines.';
  }
  const parts = windows ? windowsParts(command) : splitCommand(command);
  if (parts.length !== 1 || !parts[0]?.length) {
    return 'Solo ejecuto una orden cada vez, sin tuberías ni «&&».';
  }
  const verdict = judgeCommand(command, contextFor(cwd));
  if (verdict.kind === 'prohibido') return `La lista negra no lo permite: ${verdict.reason}.`;
  return parts[0];
}

/** En Windows `\\` es de las rutas, no un escape. Un cmdlet no es un programa: no se ejecuta. */
function windowsParts(command: string): string[][] {
  const { commands, background } = windowsCommands(command, 'powershell');
  if (background || commands.some((one) => one.script || one.why)) return [];
  return commands.map((one) => one.words);
}

export function runApproved(command: string, cwd: string): Promise<ApprovedOutcome> {
  const argv = approvedArgv(command, cwd);
  if (typeof argv === 'string') return Promise.resolve({ ok: false, output: argv });
  // En Windows, `npm` es un `.cmd`: se lanza lo que lleva dentro, sin cmd.exe.
  const real = launchable(argv[0] ?? '', argv.slice(1));
  if (!real) return Promise.resolve({ ok: false, output: texts().cli.notFound(argv[0] ?? '') });
  return new Promise((resolve) => {
    execFile(
      real.command,
      real.args,
      { cwd, shell: false, timeout: TIMEOUT, maxBuffer: 20 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        const output = `${String(stdout)}\n${String(stderr)}`.trim();
        resolve({
          ok: error === null,
          output: (error && !output ? error.message : output).slice(-TAIL) || '(no escribió nada)',
        });
      },
    );
  });
}
