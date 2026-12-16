import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { CliStatus, RealProvider } from '../../src/core/live';
import type { ModelOption, TeacherModels } from '../../src/core/teacherBrain';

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
