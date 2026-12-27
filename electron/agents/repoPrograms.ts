import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Lo que un repositorio trae en su configuración de Claude Code y se ejecuta
 * con tus permisos: hooks, servidores MCP, variables y programas de ayuda. Con
 * los alumnos Claude Code lo carga sin preguntar, así que la app avisa al
 * elegir el proyecto.
 */
const RUNS =
  /^(hooks|env|apiKeyHelper|awsAuthRefresh|awsCredentialExport|gcpAuthRefresh|otelHeadersHelper|sandbox)$/;

const SOURCES: { path: string; risky: (config: Record<string, unknown>) => boolean }[] = [
  ...['.claude/settings.json', '.claude/settings.local.json'].map((path) => ({
    path,
    risky: (config: Record<string, unknown>) => Object.keys(config).some((key) => RUNS.test(key)),
  })),
  { path: '.mcp.json', risky: (config) => Object.keys(config['mcpServers'] ?? {}).length > 0 },
];

/** Los archivos que lo traen y una huella de su contenido, para avisar otra vez si cambian. */
export async function repoPrograms(repo: string): Promise<{ files: string[]; mark: string }> {
  const files: string[] = [];
  const hash = createHash('sha256');
  for (const { path, risky } of SOURCES) {
    const text = await readFile(join(repo, path), 'utf8').catch(() => null);
    if (text === null) continue;
    let found = true; // Si no se entiende, mejor avisar.
    try {
      const config: unknown = JSON.parse(text);
      found = typeof config === 'object' && config !== null && risky(config as never);
    } catch {
      // Se queda en true.
    }
    if (!found) continue;
    files.push(path);
    hash.update(`${path}\0${text}\0`);
  }
  return { files, mark: files.length > 0 ? hash.digest('hex') : '' };
}
