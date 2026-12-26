import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { judgeRead } from '../../src/core/blacklist';

/**
 * Las instrucciones del proyecto para el profesor de Claude Code. Se lanza sin
 * la configuración del repositorio, para que uno ajeno no ejecute nada suyo, y
 * así Claude Code tampoco carga su CLAUDE.md: lo lee la app, que solo lee texto.
 */

/** Lo que entra en el prompt, como mucho. */
const MAX_CHARS = 40_000;
/** Los `@archivo` que un CLAUDE.md incluye, y los que incluyen esos. */
const MAX_DEPTH = 4;
const MAX_FILES = 40;

export async function projectNotes(repo: string): Promise<string> {
  const root = await realpath(repo).catch(() => repo);
  const seen = new Set<string>();
  const parts: string[] = [];
  const queue = ['CLAUDE.md', '.claude/CLAUDE.md', ...(await rules(root)), 'CLAUDE.local.md'].map(
    (path) => ({ path: join(root, path), depth: 0 }),
  );

  while (queue.length > 0 && seen.size < MAX_FILES) {
    const next = queue.shift();
    if (!next) break;
    const file = await readInside(root, next.path, seen);
    if (!file) continue;
    // Una regla con `paths` solo vale para esos archivos: no va siempre.
    if (file.path.startsWith('.claude/rules/') && /^---\n[\s\S]*?^paths:/m.test(file.text))
      continue;
    parts.push(`Contenido de ${file.path}:\n${file.text.trim()}`);
    if (next.depth >= MAX_DEPTH) continue;
    const included = imports(file.text).map((path) => ({
      path: join(dirname(file.real), path),
      depth: next.depth + 1,
    }));
    queue.unshift(...included);
  }
  const all = parts.join('\n\n');
  return all.length > MAX_CHARS ? `${all.slice(0, MAX_CHARS)}\n(cortado: es muy largo)` : all;
}

/** Los `@ruta` del texto, sin los que van en código. Las de fuera del proyecto no se siguen. */
function imports(text: string): string[] {
  const prose = text.replace(/^(```|~~~)[\s\S]*?^\1/gm, '').replace(/`[^`\n]*`/g, '');
  return [...prose.matchAll(/(?:^|\s)@((?:\.{1,2}\/)*[\w-][\w./-]*|\.[\w-][\w./-]*)/g)].map((m) =>
    (m[1] ?? '').replace(/\.$/, ''),
  );
}

async function rules(root: string): Promise<string[]> {
  const entries = await readdir(join(root, '.claude/rules')).catch(() => []);
  return entries
    .filter((name) => name.endsWith('.md'))
    .sort()
    .map((name) => `.claude/rules/${name}`);
}

/** Un archivo de texto del proyecto. Un enlace solo vale si no sale de él ni lleva a un secreto. */
async function readInside(root: string, path: string, seen: Set<string>) {
  try {
    const real = await realpath(path);
    if (seen.has(real) || !real.startsWith(root + sep)) return null;
    seen.add(real);
    const rel = relative(root, real).split(sep).join('/');
    const instructions = /^\.claude\/(CLAUDE\.md|rules\/[^/]+\.md)$/.test(rel);
    if (!instructions && judgeRead(real, { cwd: root }).kind !== 'libre') return null;
    const info = await stat(real);
    if (!info.isFile() || info.size > 1_000_000) return null;
    const text = await readFile(real, 'utf8');
    return text.includes('\0') || !text.trim() ? null : { path: rel, real, text };
  } catch {
    return null;
  }
}
