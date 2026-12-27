import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { CliStatus, RealProvider } from '../../src/core/live';
import type { ModelOption, TeacherModels } from '../../src/core/teacherBrain';
import { cliEnv } from './runner';
import { sandboxState } from './sandbox';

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

/** `claude auth status` responde en JSON. Solo se mira `loggedIn`: ni tu correo ni tu cuenta. */
export function claudeSignedIn(stdout: string): boolean | null {
  try {
    const loggedIn: unknown = (JSON.parse(stdout) as Record<string, unknown> | null)?.['loggedIn'];
    return typeof loggedIn === 'boolean' ? loggedIn : null;
  } catch {
    return null;
  }
}

/** `codex login status` responde «Logged in using …» o «Not logged in». */
export function codexSignedIn(output: string): boolean | null {
  if (/^not logged in/im.test(output)) return false;
  return /^logged in/im.test(output) ? true : null;
}

/** El `model_provider` de arriba del config.toml: con uno tuyo, Codex no necesita sesión. */
export function codexUsesOwnProvider(toml: string): boolean {
  const top = toml.split(/^\s*\[/m)[0] ?? '';
  const provider = /^\s*model_provider\s*=\s*["']([^"']+)["']/m.exec(top)?.[1];
  return provider !== undefined && provider !== 'openai';
}

/**
 * Si el CLI tiene la sesión iniciada. Lo dice él mismo, sin gastar tokens; la
 * app no abre sus credenciales. Sin sesión, los dos acaban con código 1. Si no
 * responde o no se entiende (un CLI antiguo), null: mejor callar que avisar mal.
 */
async function signedIn(provider: RealProvider): Promise<boolean | null> {
  // Con el mismo entorno que los alumnos: una clave en una variable también vale.
  const env = cliEnv(process.env);
  const ask = async (args: string[]) => {
    const options = { timeout: 10_000, env, cwd: homedir() };
    try {
      return await run(CLI_COMMAND[provider], args, options);
    } catch (error) {
      const { stdout = '', stderr = '' } = error as { stdout?: string; stderr?: string };
      return { stdout, stderr };
    }
  };
  if (provider === 'claude') return claudeSignedIn((await ask(['auth', 'status'])).stdout);

  // `codex login status` no cuenta ni esta clave ni un proveedor propio.
  if (env['CODEX_API_KEY']) return true;
  const { stdout, stderr } = await ask(['login', 'status']);
  const found = codexSignedIn(`${stdout}\n${stderr}`);
  if (found !== false) return found;
  const home = process.env['CODEX_HOME'] ?? join(homedir(), '.codex');
  return codexUsesOwnProvider((await readText(join(home, 'config.toml'))) ?? '') ? null : false;
}

export async function cliStatus(): Promise<CliStatus> {
  const [codex, claude, codexModel, claudeModel, codexSession, claudeSession, sandbox] =
    await Promise.all([
      version(CLI_COMMAND.codex),
      version(CLI_COMMAND.claude),
      configuredModel('codex'),
      configuredModel('claude'),
      signedIn('codex'),
      signedIn('claude'),
      sandboxState(),
    ]);
  return {
    codex: { version: codex, model: codexModel, signedIn: codexSession },
    claude: { version: claude, model: claudeModel, signedIn: claudeSession },
    sandbox,
  };
}

/**
 * Los modelos que ofrece Codex: los de su caché (`models_cache.json`) que
 * enseña en su selector, en su orden. Solo se leen nombres, nada más.
 */
export function codexModelsFromCache(json: string): ModelOption[] {
  try {
    const data = JSON.parse(json) as { models?: unknown };
    if (!Array.isArray(data.models)) return [];
    return data.models
      .filter(
        (
          m,
        ): m is {
          slug: string;
          display_name?: unknown;
          visibility?: unknown;
          priority?: unknown;
        } =>
          typeof m === 'object' && m !== null && typeof (m as { slug?: unknown }).slug === 'string',
      )
      .filter((m) => m.visibility === 'list' && MODEL.test(m.slug))
      .sort((a, b) => Number(a.priority ?? 999) - Number(b.priority ?? 999))
      .map((m) => ({
        value: m.slug,
        label: typeof m.display_name === 'string' ? m.display_name.slice(0, 120) : m.slug,
      }))
      .slice(0, 50);
  } catch {
    return [];
  }
}

/**
 * Los alias de Claude Code siempre apuntan al último modelo de cada familia.
 * Claude Code no tiene una orden que liste sus modelos: estos son los alias
 * de su documentación, y los de tu cuenta se suman desde ~/.claude.json.
 */
const CLAUDE_ALIASES: ModelOption[] = [
  { value: 'opus', label: 'Opus' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'haiku', label: 'Haiku' },
  { value: 'opus[1m]', label: 'Opus (1M context)' },
  { value: 'sonnet[1m]', label: 'Sonnet (1M context)' },
];

/**
 * Los modelos de Claude Code: sus alias y los que tu cuenta tiene además
 * (Claude Code los guarda en ~/.claude.json, `additionalModelOptionsCache`).
 * Solo se leen el nombre y la etiqueta: nada de credenciales.
 */
export function claudeModelsFromConfig(json: string | null): ModelOption[] {
  const extra: ModelOption[] = [];
  try {
    const options: unknown = json
      ? (JSON.parse(json) as Record<string, unknown>)['additionalModelOptionsCache']
      : null;
    if (Array.isArray(options)) {
      for (const option of options) {
        const value: unknown = (option as Record<string, unknown> | null)?.['value'];
        const label: unknown = (option as Record<string, unknown> | null)?.['label'];
        if (typeof value === 'string' && MODEL.test(value)) {
          extra.push({ value, label: typeof label === 'string' ? label.slice(0, 120) : value });
        }
      }
    }
  } catch {
    // Sin la lista extra quedan los alias, que siempre valen.
  }
  return [
    ...CLAUDE_ALIASES,
    ...extra.filter((e) => !CLAUDE_ALIASES.some((a) => a.value === e.value)),
  ];
}

/**
 * El catálogo completo de Codex: `codex debug models` imprime en JSON los
 * modelos que enseña su selector (los de serie más los que trae del
 * servidor), con el mismo formato que su caché. Si la orden falla (un Codex
 * antiguo, sin red), se usa la caché que deja Codex en ~/.codex.
 */
async function codexCatalog(codexHome: string): Promise<ModelOption[]> {
  try {
    const { stdout } = await run(CLI_COMMAND.codex, ['debug', 'models'], {
      timeout: 15_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    const models = codexModelsFromCache(stdout);
    if (models.length) return models;
  } catch {
    // Sigue con la caché.
  }
  const cache = await readText(join(codexHome, 'models_cache.json'));
  return cache ? codexModelsFromCache(cache) : [];
}

export async function teacherModels(): Promise<TeacherModels> {
  const codexHome = process.env['CODEX_HOME'] ?? join(homedir(), '.codex');
  const claudeFile = process.env['CLAUDE_CONFIG_DIR']
    ? join(process.env['CLAUDE_CONFIG_DIR'], '.claude.json')
    : join(homedir(), '.claude.json');
  const [codex, claude, configured] = await Promise.all([
    codexCatalog(codexHome),
    readText(claudeFile),
    configuredModel('codex'),
  ]);
  if (configured && !codex.some((m) => m.value === configured)) {
    codex.unshift({ value: configured, label: configured });
  }
  return { claude: claudeModelsFromConfig(claude), codex };
}
