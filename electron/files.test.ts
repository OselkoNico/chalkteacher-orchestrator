import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FileSourceSchema, isSafeRelativePath } from '../src/core/files';
import {
  changedFiles,
  fingerprint,
  readBranchFile,
  readProjectFile,
  writeProjectFile,
} from './files';

/** Prueba la lectura y el guardado en un repositorio desechable. */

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

function throwawayRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'chalk-files-'));
  dirs.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', 'saludo.ts'), "export const saludo = 'hola';\n");
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'inicio');
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('rutas', () => {
  it('solo acepta rutas relativas dentro del repositorio y fuera de .git', () => {
    expect(isSafeRelativePath('src/saludo.ts')).toBe(true);
    expect(isSafeRelativePath('.github/workflows/ci.yml')).toBe(true);
    for (const bad of [
      '../fuera.txt',
      'src/../../fuera.txt',
      '/etc/passwd',
      'C:/Windows/win.ini',
      '.git/config',
      'sub/.git/HEAD',
      'src//saludo.ts',
      './src/saludo.ts',
      'src\\saludo.ts',
      'con\u0000nulo',
    ]) {
      expect(isSafeRelativePath(bad), bad).toBe(false);
    }
    expect(FileSourceSchema.safeParse({ path: '../x', taskId: null }).success).toBe(false);
    expect(FileSourceSchema.safeParse({ path: 'x', taskId: 'rm -rf' }).success).toBe(false);
  });
});

describe('leer', () => {
  it('lee el archivo con cómo estaba en el último commit', async () => {
    const repo = throwawayRepo();
    writeFileSync(join(repo, 'src', 'saludo.ts'), "export const saludo = 'adiós';\n");
    const file = await readProjectFile(repo, 'src/saludo.ts');
    expect(file).toMatchObject({
      kind: 'texto',
      content: "export const saludo = 'adiós';\n",
      original: "export const saludo = 'hola';\n",
      readOnly: null,
    });
  });

  it('un archivo nuevo no tiene original', async () => {
    const repo = throwawayRepo();
    writeFileSync(join(repo, 'nuevo.md'), '# Nuevo\n');
    expect(await readProjectFile(repo, 'nuevo.md')).toMatchObject({ original: null });
  });

  it('no lee binarios, ni fuera del repositorio, ni a través de un enlace', async () => {
    const repo = throwawayRepo();
    writeFileSync(join(repo, 'foto.png'), Buffer.from([0x89, 0x50, 0, 0, 1]));
    expect(await readProjectFile(repo, 'foto.png')).toMatchObject({ kind: 'no_editable' });

    const outside = mkdtempSync(join(tmpdir(), 'chalk-fuera-'));
    dirs.push(outside);
    writeFileSync(join(outside, 'secreto.txt'), 'secreto');
    symlinkSync(join(outside, 'secreto.txt'), join(repo, 'enlace.txt'));
    expect(await readProjectFile(repo, 'enlace.txt')).toMatchObject({ kind: 'no_editable' });
    expect(await readProjectFile(repo, '../secreto.txt')).toMatchObject({ kind: 'no_editable' });
    // Uno que no existe (p. ej. de una tarea simulada): no se ofrece abrirlo en el editor.
    expect(await readProjectFile(repo, 'src/pacientes/FichaPaciente.tsx')).toMatchObject({
      kind: 'no_editable',
      missing: true,
    });

    symlinkSync(join(repo, '.git'), join(repo, 'gitdir'));
    expect(await readProjectFile(repo, 'gitdir/config')).toMatchObject({ kind: 'no_editable' });
  });
});

describe('guardar', () => {
  it('guarda si nadie lo ha cambiado y devuelve la nueva huella', async () => {
    const repo = throwawayRepo();
    const file = await readProjectFile(repo, 'src/saludo.ts');
    if (file.kind !== 'texto') throw new Error('debería ser texto');
    const result = await writeProjectFile(repo, 'src/saludo.ts', 'nuevo\n', file.version);
    expect(result).toEqual({ ok: true, version: fingerprint('nuevo\n') });
    expect(readFileSync(join(repo, 'src', 'saludo.ts'), 'utf8')).toBe('nuevo\n');
    expect(await changedFiles(repo)).toEqual(['src/saludo.ts']);
  });

  it('no pisa lo que haya cambiado otro mientras tanto', async () => {
    const repo = throwawayRepo();
    const file = await readProjectFile(repo, 'src/saludo.ts');
    if (file.kind !== 'texto') throw new Error('debería ser texto');
    writeFileSync(join(repo, 'src', 'saludo.ts'), 'lo cambió el alumno\n');
    const result = await writeProjectFile(repo, 'src/saludo.ts', 'mío\n', file.version);
    expect(result.ok).toBe(false);
    expect(readFileSync(join(repo, 'src', 'saludo.ts'), 'utf8')).toBe('lo cambió el alumno\n');
  });

  it('no crea archivos ni escribe fuera o en .git', async () => {
    const repo = throwawayRepo();
    const any = fingerprint('');
    expect((await writeProjectFile(repo, 'nuevo.ts', 'x', any)).ok).toBe(false);
    expect((await writeProjectFile(repo, '../fuera.ts', 'x', any)).ok).toBe(false);
    const config = readFileSync(join(repo, '.git', 'config'), 'utf8');
    expect((await writeProjectFile(repo, '.git/config', 'x', fingerprint(config))).ok).toBe(false);
    expect(readFileSync(join(repo, '.git', 'config'), 'utf8')).toBe(config);
  });
});

describe('tarea aprobada', () => {
  it('enseña los cambios de su rama, sin editar, hasta que se fusiona', async () => {
    const repo = throwawayRepo();
    git(repo, 'switch', '-q', '-c', 'tarea/t1-saludo');
    writeFileSync(join(repo, 'src', 'saludo.ts'), "export const saludo = 'hola, Osel';\n");
    git(repo, 'commit', '-qam', 'T1');
    git(repo, 'switch', '-q', 'main');

    const file = await readBranchFile(repo, 'tarea/t1-saludo', 'src/saludo.ts');
    expect(file).toMatchObject({
      kind: 'texto',
      content: "export const saludo = 'hola, Osel';\n",
      original: "export const saludo = 'hola';\n",
    });
    expect(file.kind === 'texto' && file.readOnly).toContain('tarea/t1-saludo');

    git(repo, 'merge', '-q', '--ff-only', 'tarea/t1-saludo');
    expect(await readBranchFile(repo, 'tarea/t1-saludo', 'src/saludo.ts')).toMatchObject({
      readOnly: null,
      original: "export const saludo = 'hola, Osel';\n",
    });
    expect(await readBranchFile(repo, 'no-existe', 'src/saludo.ts')).toMatchObject({
      kind: 'no_editable',
    });
  });
});
