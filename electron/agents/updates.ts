import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import type { RealProvider } from '../../src/core/live';
import type { CliUpdateResult, CliVersions } from '../../src/core/system';
import { CLI_COMMAND, cliStatus } from './cli';
import { texts } from '../language';

/**
 * Actualizar los CLI de cada IA sin salir de la app. Se usa la misma vía con
 * la que los instalaste: Claude Code se actualiza solo (`claude update`);
 * Codex, con npm o Homebrew según dónde esté. La última versión publicada se
 * mira en npm, que es donde las dos IA publican sus CLI.
 */

const run = promisify(execFile);

export const NPM_PACKAGE: Record<RealProvider, string> = {
  codex: '@openai/codex',
  claude: '@anthropic-ai/claude-code',
};

export interface UpdatePlan {
  command: string;
  args: string[];
}

/**
 * Cómo se actualiza un CLI instalado en `found` (la ruta del PATH) que en
 * realidad es `real` (siguiendo enlaces). null: la app no sabe hacerlo.
 */
export function updatePlan(provider: RealProvider, found: string, real: string): UpdatePlan | null {
  if (provider === 'claude') return { command: found, args: ['update'] };
  if (real.includes('/Cellar/') || real.includes('/Caskroom/')) {
    return { command: 'brew', args: ['upgrade', CLI_COMMAND.codex] };
  }
  if (real.includes(`/node_modules/${NPM_PACKAGE.codex}/`)) {
    // El npm de esa misma instalación de Node (nvm, fnm…), no otro que haya en el PATH.
    const npm = join(dirname(found), 'npm');
    return {
      command: existsSync(npm) ? npm : 'npm',
      args: ['install', '--global', `${NPM_PACKAGE.codex}@latest`],
    };
  }
  return null;
}

/** La ruta del CLI en tu PATH y adónde apunta de verdad. */
async function locate(provider: RealProvider): Promise<{ found: string; real: string } | null> {
  try {
    const { stdout } = await run('which', [CLI_COMMAND[provider]], { timeout: 5000 });
    const found = stdout.trim();
    if (!found) return null;
    return { found, real: await realpath(found).catch(() => found) };
  } catch {
    return null;
  }
}

async function latest(provider: RealProvider): Promise<string | null> {
  try {
    const { stdout } = await run('npm', ['view', NPM_PACKAGE[provider], 'version'], {
      timeout: 20_000,
    });
    return /^\d+\.\d+\.\d+[\w.-]*$/.exec(stdout.trim())?.[0] ?? null;
  } catch {
    return null;
  }
}

/** La versión instalada, la última publicada y cómo se actualizaría cada CLI. */
export async function cliVersions(): Promise<Record<RealProvider, CliVersions>> {
  const status = await cliStatus();
  const one = async (provider: RealProvider): Promise<CliVersions> => {
    const [newest, where] = await Promise.all([latest(provider), locate(provider)]);
    const plan = where ? updatePlan(provider, where.found, where.real) : null;
    return {
      installed: status[provider].version,
      latest: newest,
      how: plan ? [plan.command.split('/').at(-1), ...plan.args].join(' ') : null,
    };
  };
  const [codex, claude] = await Promise.all([one('codex'), one('claude')]);
  return { codex, claude };
}

/** Actualiza un CLI y dice qué versión queda. Nunca con alumnos trabajando. */
export async function updateCli(provider: RealProvider): Promise<CliUpdateResult> {
  const where = await locate(provider);
  const plan = where ? updatePlan(provider, where.found, where.real) : null;
  if (!plan) {
    return { ok: false, version: null, output: texts().errors.updateUnknown };
  }
  let output: string;
  let ok = true;
  try {
    const done = await run(plan.command, plan.args, {
      timeout: 5 * 60_000,
      maxBuffer: 10 * 1024 * 1024,
    });
    output = `${done.stdout}\n${done.stderr}`;
  } catch (error) {
    ok = false;
    const e = error as { stdout?: string; stderr?: string; message?: string };
    output = `${e.stdout ?? ''}\n${e.stderr ?? ''}\n${e.message ?? ''}`;
  }
  const version = (await cliStatus())[provider].version;
  return { ok, version, output: output.trim().slice(-2000) };
}
