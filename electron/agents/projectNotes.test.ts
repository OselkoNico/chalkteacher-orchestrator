import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { projectNotes } from './projectNotes';
import { repoPrograms } from './repoPrograms';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function repo(files: Record<string, string>): string {
  const base = mkdtempSync(join(tmpdir(), 'chalk-notes-'));
  dirs.push(base);
  writeFileSync(join(base, 'fuera.md'), 'DE-FUERA');
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(base, 'repo', path, '..'), { recursive: true });
    writeFileSync(join(base, 'repo', path), content);
  }
  return join(base, 'repo');
}

describe('las instrucciones del proyecto para el profesor', () => {
  it('junta CLAUDE.md, lo que incluye y las reglas generales', async () => {
    const notes = await projectNotes(
      repo({
        'CLAUDE.md': 'Norma uno. Mira @docs/estilo.md y escribe a a@b.com.\n`@docs/no.md`',
        'docs/estilo.md': 'Norma dos @../CLAUDE.md',
        'docs/no.md': 'NO-INCLUIDA',
        '.claude/rules/todo.md': 'Norma tres',
        '.claude/rules/solo-api.md': '---\npaths:\n  - api/**\n---\nREGLA-DE-RUTA',
      }),
    );
    for (const text of ['Norma uno', 'Norma dos', 'Norma tres']) expect(notes).toContain(text);
    expect(notes.match(/Norma uno/g)).toHaveLength(1);
    expect(notes).not.toMatch(/NO-INCLUIDA|REGLA-DE-RUTA/);
  });

  it('un enlace vale dentro del proyecto; fuera de él o a un secreto, no', async () => {
    const dir = repo({ 'AGENTS.md': 'Norma', '.env': 'CLAVE=1' });
    symlinkSync('AGENTS.md', join(dir, 'CLAUDE.md'));
    expect(await projectNotes(dir)).toContain('Norma');
    const other = repo({ 'CLAUDE.md': 'Hola @../fuera.md @.env', '.env': 'CLAVE=1' });
    symlinkSync('../fuera.md', join(other, 'CLAUDE.local.md'));
    const notes = await projectNotes(other);
    expect(notes).toContain('Hola');
    expect(notes).not.toMatch(/DE-FUERA|CLAVE/);
    expect(await projectNotes(repo({ 'a.txt': '' }))).toBe('');
  });
});

describe('lo que un repositorio ejecuta con Claude Code', () => {
  it('avisa de hooks, MCP y lo que no se entiende, no de unos permisos', async () => {
    const quiet = repo({ '.claude/settings.json': '{"permissions":{"allow":[]}}' });
    expect(await repoPrograms(quiet)).toEqual({ files: [], mark: '' });
    const loud = await repoPrograms(
      repo({
        '.claude/settings.json': '{"hooks":{}}',
        '.claude/settings.local.json': 'roto',
        '.mcp.json': '{"mcpServers":{"x":{}}}',
      }),
    );
    expect(loud.files).toHaveLength(3);
    expect(loud.mark).toMatch(/^[a-f0-9]{64}$/);
  });
});
