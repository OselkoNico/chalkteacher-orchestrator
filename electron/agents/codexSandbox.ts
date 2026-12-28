import { existsSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { runCommand } from '../command';
import type { SandboxSetup } from '../../src/core/live';

/**
 * El sandbox de Codex en Windows. El completo (`elevated`) ejecuta las órdenes
 * con un usuario aparte, sin internet y sin poder escribir fuera de la carpeta.
 * Se prepara una sola vez, y Windows pide permiso de administrador para eso.
 * El otro que tiene Codex (`unelevated`) no corta la red de verdad: no se usa.
 */

type Run = (
  command: string,
  args: readonly string[],
  options: { cwd: string; timeout: number },
) => Promise<{ stdout: string; stderr: string }>;

const codexHome = () => process.env['CODEX_HOME'] ?? join(homedir(), '.codex');

/** Lo que pone en tu config.toml: `sandbox` dentro de `[windows]`. */
export function windowsSandboxFromToml(toml: string): string | null {
  let table = '';
  for (const line of toml.split(/\r?\n/)) {
    const header = /^\s*\[([^\]]+)\]/.exec(line)?.[1];
    if (header !== undefined) table = header.trim();
    const [, key, value] = /^\s*([\w.]+)\s*=\s*["']([\w-]+)["']/.exec(line) ?? [];
    if (key && [table, key].filter(Boolean).join('.') === 'windows.sandbox') return value ?? null;
  }
  return null;
}

function configured(home: string): string | null {
  try {
    return windowsSandboxFromToml(readFileSync(join(home, 'config.toml'), 'utf8'));
  } catch {
    return null;
  }
}

/** Las opciones con las que se lanza Codex aquí. Si ya usas su sandbox más nuevo (`mxc`), se respeta. */
export function windowsSandboxArgs(
  platform: NodeJS.Platform = process.platform,
  home: string = codexHome(),
): string[] {
  if (platform !== 'win32' || configured(home) === 'mxc') return [];
  return ['-c', 'windows.sandbox="elevated"'];
}

/** Si ya está preparado. Se mira la marca que deja Codex: así no se pide permiso solo por mirar. */
export function windowsSandboxReady(home: string = codexHome()): boolean {
  return configured(home) === 'mxc' || existsSync(join(home, '.sandbox', 'setup_marker.json'));
}

const defaultRun: Run = (command, args, options) => runCommand(command, args, options);

/** Lo prepara. Windows enseña su ventana de permiso; si dices que no, no pasa nada. */
export async function setupWindowsSandbox(
  run: Run = defaultRun,
  ready: () => boolean = windowsSandboxReady,
): Promise<SandboxSetup> {
  let output: string;
  try {
    const args = ['sandbox', '-c', 'windows.sandbox="elevated"', '--', 'cmd.exe', '/d', '/c'];
    const done = await run('codex', [...args, 'echo listo'], {
      cwd: tmpdir(),
      timeout: 5 * 60_000,
    });
    output = `${done.stdout}\n${done.stderr}`;
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string; message?: string };
    output = `${e.stdout ?? ''}\n${e.stderr ?? ''}`.trim() || (e.message ?? '');
  }
  return { ok: ready(), output: output.trim().slice(-2000) };
}

/**
 * Espera a que el sandbox llegue a la carpeta de la tarea. Codex va dando
 * permisos en segundo plano y, hasta entonces, las órdenes se ejecutan en
 * `C:\` sin avisar: el alumno creería que el proyecto está vacío.
 */
export async function folderReachable(
  cwd: string,
  signal: AbortSignal,
  { run = defaultRun, wait = 1000, tries = 20 }: { run?: Run; wait?: number; tries?: number } = {},
): Promise<boolean> {
  const powershell = win32.join(
    process.env['SystemRoot'] ?? 'C:\\Windows',
    'System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  );
  const args = ['sandbox', ...windowsSandboxArgs('win32'), '--', powershell, '-NoProfile'];
  for (let i = 0; i < tries && !signal.aborted; i += 1) {
    const look = [...args, '-Command', "if (Test-Path .git) { 'LISTO' }"];
    const { stdout } = await run('codex', look, { cwd, timeout: 60_000 }).catch(() => ({
      stdout: '',
    }));
    if (/^LISTO\s*$/m.test(stdout)) return true;
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  return false;
}
