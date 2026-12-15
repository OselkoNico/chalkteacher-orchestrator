import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { collectChanges, discardWorktree, prepareWorktree, restoreSnapshot, snapshot } from './git';

/** Puntos de control en un repositorio desechable, con git de verdad. */

const dirs: string[] = [];
const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Prueba',
  GIT_AUTHOR_EMAIL: 'prueba@example.com',
  GIT_COMMITTER_NAME: 'Prueba',
  GIT_COMMITTER_EMAIL: 'prueba@example.com',
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: GIT_ENV });

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function taskFolder() {
  const repo = mkdtempSync(join(tmpdir(), 'chalk-repo-'));
  const root = mkdtempSync(join(tmpdir(), 'chalk-wt-'));
  dirs.push(repo, root);
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'saludo.ts'), "export const saludo = 'hola';\n");
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'inicio');
  const dir = join(root, 'T1');
  const branch = 'tarea/t1-saludo';
  await prepareWorktree(repo, branch, dir);
  return { repo, dir, branch };
}

const refs = (repo: string) =>
  git(repo, 'for-each-ref', '--format=%(refname)', 'refs/chalkteacher/').trim();

describe('puntos de control', () => {
  it('vuelve a una entrega anterior sin perder la de ahora', async () => {
    const { repo, dir, branch } = await taskFolder();
    // Primera entrega: cambia el saludo.
    writeFileSync(join(dir, 'saludo.ts'), "export const saludo = 'hola, Osel';\n");
    await collectChanges(dir);
    const first = await snapshot(dir, branch);
    // Segunda: otro cambio y un archivo nuevo.
    writeFileSync(join(dir, 'saludo.ts'), "export const saludo = 'adiós';\n");
    writeFileSync(join(dir, 'nuevo.ts'), 'export {};\n');
    await collectChanges(dir);
    const second = await snapshot(dir, branch);

    // Volver a la primera: lo de ahora ya está guardado, no hace otra foto.
    expect(await restoreSnapshot(dir, branch, first.sha)).toEqual({ saved: null });
    expect(readFileSync(join(dir, 'saludo.ts'), 'utf8')).toContain('hola, Osel');
    expect(existsSync(join(dir, 'nuevo.ts'))).toBe(false);
    expect(await collectChanges(dir)).toEqual([{ path: 'saludo.ts', added: 1, removed: 1 }]);
    // La rama y su historial no se tocan.
    expect(git(dir, 'log', '--format=%s').trim()).toBe('inicio');

    // Lo editas a mano y vuelves a la segunda: tu edición queda como otra foto.
    writeFileSync(join(dir, 'saludo.ts'), "export const saludo = 'editado';\n");
    const { saved } = await restoreSnapshot(dir, branch, second.sha);
    expect(saved).not.toBeNull();
    expect(readFileSync(join(dir, 'nuevo.ts'), 'utf8')).toBe('export {};\n');
    await restoreSnapshot(dir, branch, saved?.sha ?? '');
    expect(readFileSync(join(dir, 'saludo.ts'), 'utf8')).toContain('editado');

    expect(refs(repo).split('\n')).toHaveLength(3);
    await discardWorktree(repo, dir, branch);
    expect(refs(repo)).toBe('');
  });

  it('solo vuelve a fotos de esa tarea', async () => {
    const { repo, dir, branch } = await taskFolder();
    const head = git(repo, 'rev-parse', 'HEAD').trim();
    await expect(restoreSnapshot(dir, branch, head)).rejects.toThrow();
  });
});
