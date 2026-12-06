import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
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

const MODEL = /^[\w.:/[\]-]{1,80}$/;

/** `model = "…"` de ~/.codex/config.toml, solo en la parte de arriba (antes de cualquier [sección]). */
export function codexModelFromToml(toml: string): string | null {
  for (const line of toml.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) break;
    const found = /^\s*model\s*=\s*["']([^"']+)["']/.exec(line)?.[1];
    if (found) return MODEL.test(found) ? found : null;
  }
  return null;
}

/** `"model"` de ~/.claude/settings.json, si lo has fijado. */
export function claudeModelFromSettings(json: string): string | null {
  try {
    const model: unknown = (JSON.parse(json) as Record<string, unknown>)['model'];
    return typeof model === 'string' && MODEL.test(model) ? model : null;
  } catch {
    return null;
  }
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

/**
 * El modelo que usará cada CLI según tu configuración. Solo se lee la clave
 * del modelo: nada de credenciales. null significa «el que traiga por defecto».
 */
export async function configuredModel(provider: RealProvider): Promise<string | null> {
  if (provider === 'codex') {
    const home = process.env['CODEX_HOME'] ?? join(homedir(), '.codex');
    const toml = await readText(join(home, 'config.toml'));
    return toml ? codexModelFromToml(toml) : null;
  }
  const home = process.env['CLAUDE_CONFIG_DIR'] ?? join(homedir(), '.claude');
  const json = await readText(join(home, 'settings.json'));
  return json ? claudeModelFromSettings(json) : null;
}

export async function cliStatus(): Promise<CliStatus> {
  const [codex, claude, codexModel, claudeModel] = await Promise.all([
    version(CLI_COMMAND.codex),
    version(CLI_COMMAND.claude),
    configuredModel('codex'),
    configuredModel('claude'),
  ]);
  return {
    codex: { version: codex, model: codexModel },
    claude: { version: claude, model: claudeModel },
  };
}
