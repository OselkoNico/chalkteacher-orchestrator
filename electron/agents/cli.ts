import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { CliStatus, RealProvider } from '../../src/core/live';

const run = promisify(execFile);

/** El nombre del programa de cada IA. Se busca en el PATH, como en tu terminal. */
export const CLI_COMMAND: Record<RealProvider, string> = { codex: 'codex', claude: 'claude' };

/**
 * Una app abierta desde el Finder no hereda el PATH de tu terminal, así que no
 * encontraría codex ni claude. Se le pregunta una vez a tu shell de inicio.
 */
export async function adoptLoginShellPath(): Promise<void> {
  if (process.platform === 'win32') return;
  const shell = process.env['SHELL'] ?? '/bin/zsh';
  try {
    const { stdout } = await run(shell, ['-ilc', 'printf "__PATH__%s" "$PATH"'], {
      timeout: 5000,
    });
    const found = stdout.split('__PATH__')[1]?.trim();
    if (found) process.env['PATH'] = found;
  } catch {
    // Si falla, se queda el PATH que haya: como mucho, no encontrará los CLI.
  }
}

async function version(command: string): Promise<string | null> {
  try {
    const { stdout } = await run(command, ['--version'], { timeout: 10_000 });
    return /\d+\.\d+\.\d+[\w.-]*/.exec(stdout)?.[0] ?? null;
  } catch {
    return null;
  }
}

export async function cliStatus(): Promise<CliStatus> {
  const [codex, claude] = await Promise.all([
    version(CLI_COMMAND.codex),
    version(CLI_COMMAND.claude),
  ]);
  return { codex: { version: codex }, claude: { version: claude } };
}
