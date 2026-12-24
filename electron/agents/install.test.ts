import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { installsAsCommitted, withInstallCheck } from './install';

/** Con git de verdad, en un repositorio desechable. No instala nada. */

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const put = (dir: string, path: string, content: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.com', ...args], {
    cwd,
  });

function project(scripts: Record<string, string> = { test: 'vitest run' }) {
  const dir = mkdtempSync(join(tmpdir(), 'chalk-install-'));
  dirs.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  put(dir, 'package.json', JSON.stringify({ name: 'x', scripts }));
  put(dir, 'package-lock.json', '{}');
  put(dir, 'src/a.ts', 'export {};\n');
  put(dir, '.gitignore', 'node_modules\n.npmrc\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'inicio');
  return dir;
}

describe('instalar lo que ya pide el proyecto', () => {
  it('se reconoce aunque haya cambiado su código', async () => {
    const dir = project();
    put(dir, 'src/a.ts', 'export const a = 1;\n');
    put(dir, 'src/b.ts', 'export {};\n');
    for (const command of ['npm ci', 'npm install', 'npm ci --no-audit --no-fund', 'yarn'])
      expect(await installsAsCommitted(command, dir), command).toBe(true);
  });

  it('no, si la orden pide otra cosa', async () => {
    const dir = project();
    for (const command of [
      'npm install zod',
      'npm exec algo',
      'npm update',
      'npm ci --prefix ../otra',
      'npm ci --registry=https://example.com',
      'npm ci && npm test',
      'A=1 npm ci',
      './npm ci',
      'pip install -r requirements.txt',
    ])
      expect(await installsAsCommitted(command, dir), command).toBe(false);
  });

  it('no, si ha cambiado o añadido lo que decide qué se instala', async () => {
    const changes: ((dir: string) => void)[] = [
      (d) => put(d, 'package.json', JSON.stringify({ name: 'x', scripts: { prepare: 'x' } })),
      (d) => put(d, 'package-lock.json', '{ }'),
      (d) => rmSync(join(d, 'package-lock.json')),
      (d) => put(d, '.npmrc', 'a=b'), // Aunque git lo ignore.
      (d) => put(d, 'binding.gyp', '{}'),
      (d) => put(d, 'packages/otro/package.json', '{}'),
      (d) => {
        put(d, 'yarn.lock', '');
        git(d, 'add', 'yarn.lock');
      },
      (d) => {
        // Escondido a git status.
        git(d, 'update-index', '--assume-unchanged', 'package.json');
        put(d, 'package.json', '{}');
      },
      (d) => {
        put(d, 'src/copia.json', '{}');
        rmSync(join(d, 'package-lock.json'));
        symlinkSync('src/copia.json', join(d, 'package-lock.json'));
      },
    ];
    for (const [i, change] of changes.entries()) {
      const dir = project();
      change(dir);
      expect(await installsAsCommitted('npm ci', dir), `cambio ${i}`).toBe(false);
    }
  });

  it('si el proyecto ejecuta algo suyo al instalar, solo con la carpeta sin tocar', async () => {
    const dir = project({ prepare: 'node src/a.ts' });
    put(dir, '.chalkteacher/T1.md', 'ficha');
    expect(await installsAsCommitted('npm ci', dir)).toBe(true);
    put(dir, 'node_modules/x/index.js', '');
    expect(await installsAsCommitted('npm ci', dir)).toBe(true);
    expect(await installsAsCommitted('npm install', dir)).toBe(false);
    put(dir, 'src/a.ts', 'export const a = 1;\n');
    expect(await installsAsCommitted('npm ci', dir)).toBe(false);
    expect(await installsAsCommitted('npm ci --ignore-scripts', dir)).toBe(true);
  });

  it('se reconoce igual si se llega a la carpeta por un enlace', async () => {
    const dir = project();
    const links = mkdtempSync(join(tmpdir(), 'chalk-install-'));
    dirs.push(links);
    symlinkSync(dir, join(links, 'enlace'));
    expect(await installsAsCommitted('npm ci', join(links, 'enlace'))).toBe(true);
  });

  it('fuera de un repositorio, no', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'chalk-install-'));
    dirs.push(dir);
    put(dir, 'package.json', '{}');
    expect(await installsAsCommitted('npm ci', dir)).toBe(false);
  });
});

describe('la marca de la petición', () => {
  const request = { tool: 'Bash', command: 'npm ci', reason: '', what: 'Instalar' };

  it('la pone la app, y avisa si el alumno cambió algo', async () => {
    const dir = project();
    expect(await withInstallCheck(request, dir)).toEqual({ ...request, trustedInstall: true });
    put(dir, 'package.json', '{}');
    const changed = await withInstallCheck({ ...request, trustedInstall: true }, dir);
    expect(changed.trustedInstall).toBeUndefined();
    expect(changed.what).toBe('Instalar (revísalo: puede no ser lo que pide tu proyecto)');
  });
});
