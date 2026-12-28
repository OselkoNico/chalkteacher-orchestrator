import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { run as runProgram } from '../command';
import { windowsSandboxReady } from './codexSandbox';
import type { SandboxState } from '../../src/core/live';

/**
 * El sandbox de los alumnos Claude. En el Mac viene con el sistema; en Linux,
 * Claude Code usa `bubblewrap` (bwrap) y `socat`, que hay que instalar, y en
 * algunos Ubuntu AppArmor no deja que bwrap arranque. Sin sandbox los alumnos
 * Claude no trabajan, así que la app lo mira antes y dice cómo arreglarlo.
 *
 * Claude Code no tiene sandbox en Windows: allí trabajan solo los alumnos
 * Codex, con el suyo, que se prepara una vez (codexSandbox.ts).
 */
type Run = (command: string, args: string[]) => Promise<unknown>;
const defaultRun: Run = (command, args) => runProgram(command, args, { timeout: 5000 });

interface Options {
  platform?: NodeJS.Platform;
  path?: string;
  exists?: (path: string) => boolean;
  run?: Run;
  codexReady?: () => boolean;
}

export async function sandboxState({
  platform = process.platform,
  path = process.env['PATH'] ?? '',
  exists = existsSync,
  run = defaultRun,
  codexReady = windowsSandboxReady,
}: Options = {}): Promise<SandboxState> {
  if (platform === 'win32') return codexReady() ? 'windows' : 'windows-setup';
  if (platform !== 'linux') return 'ok';
  const dirs = path.split(delimiter).filter(Boolean);
  const installed = (command: string) => dirs.some((dir) => exists(join(dir, command)));
  if (!installed('bwrap') || !installed('socat')) return 'missing';
  try {
    // Lo mismo que necesita Claude Code: usuario y red aparte. No hace nada más.
    await run('bwrap', ['--ro-bind', '/', '/', '--unshare-user', '--unshare-net', 'true']);
    return 'ok';
  } catch {
    return 'blocked';
  }
}
