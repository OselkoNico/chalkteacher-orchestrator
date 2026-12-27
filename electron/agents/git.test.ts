import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  commitAndRemove,
  collectChanges,
  discardWorktree,
  prepareWorktree,
  restoreSnapshot,
  snapshot,
} from './git';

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
  // Los finales de línea, tal cual: Git para Windows los cambia de serie.
  git(repo, 'config', 'core.autocrlf', 'false');
  // La fusión desde la app usa tu identidad de Git, como en tu Mac.
  git(repo, 'config', 'user.name', 'Prueba');
  git(repo, 'config', 'user.email', 'prueba@example.com');
  writeFileSync(join(repo, 'saludo.ts'), "export const saludo = 'hola';\n");
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'inicio');
  const dir = join(root, 'T1');
  const branch = 'tarea/t1-saludo';
  await prepareWorktree(repo, branch, dir);
  return { repo, dir, branch };
}

describe('ganchos', () => {
  it('la app no ejecuta los del repositorio al preparar, guardar ni aprobar una tarea', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'chalk-repo-'));
    const root = mkdtempSync(join(tmpdir(), 'chalk-wt-'));
    dirs.push(repo, root);
    git(repo, 'init', '-q', '-b', 'main');
    // Los finales de línea, tal cual: Git para Windows los cambia de serie.
    git(repo, 'config', 'core.autocrlf', 'false');
    git(repo, 'config', 'user.name', 'Prueba');
    git(repo, 'config', 'user.email', 'prueba@example.com');
    const mark = join(root, 'ejecutado');
    mkdirSync(join(repo, '.githooks'));
    for (const name of ['post-checkout', 'pre-commit', 'prepare-commit-msg', 'post-commit'])
      writeFileSync(join(repo, '.githooks', name), `#!/bin/sh\necho ${name} >> '${mark}'\n`, {
        mode: 0o755,
      });
    git(repo, 'add', '-A');
    git(repo, 'commit', '-qm', 'inicio');
    git(repo, 'config', 'core.hooksPath', '.githooks');

    const dir = join(root, 'T1');
    await prepareWorktree(repo, 'tarea/t1', dir);
    writeFileSync(join(dir, 'a.ts'), 'export {};\n');
    await collectChanges(dir);
    await snapshot(dir, 'tarea/t1');
    await commitAndRemove(repo, dir, 'tarea');
    expect(git(repo, 'log', '--format=%s', '-1', 'tarea/t1').trim()).toBe('tarea');
    expect(existsSync(mark)).toBe(false);
  });
});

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

it('conserva cambios sin commit, compara solo la referencia propia y bloquea cambios posteriores', async () => {
  const { repo, dir, branch } = await taskFolder();
  const { compareDelivery, commitAndRemove } = await import('./git');
  writeFileSync(join(dir, 'new.ts'), 'hello');
  const point = await snapshot(dir, branch);
  await discardWorktree(repo, dir, branch, true);
  expect(readFileSync(join(dir, 'new.ts'), 'utf8')).toBe('hello');
  expect(
    await compareDelivery(repo, dir, branch, point.sha, 'original', undefined, 'new.ts'),
  ).toContain('+hello');
  await expect(discardWorktree(repo, dir, 'tarea/t2-test')).rejects.toThrow();
  writeFileSync(join(dir, 'new.ts'), 'changed');
  await expect(commitAndRemove(repo, dir, 'test', { branch, tree: point.tree })).rejects.toThrow(
    /cambió/,
  );
  expect(existsSync(dir)).toBe(true);
});
it('busca más allá de las primeras 5000 rutas', async () => {
  const { repo } = await taskFolder();
  const { listFiles } = await import('./git');
  for (let n = 0; n < 5010; n++) writeFileSync(join(repo, 'x' + n), '');
  writeFileSync(join(repo, 'zz-target'), '');
  expect((await listFiles(repo)).files).not.toContain('zz-target');
  expect(await listFiles(repo, 80, 'TARGET')).toEqual({ files: ['zz-target'], total: 1 });
});
it('integración local con cancelación y comprobación de copia sucia', async () => {
  const { repo, dir, branch } = await taskFolder();
  const { integrate } = await import('../integration');
  writeFileSync(join(dir, 'new.ts'), 'hello');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'delivery');
  const commit = git(dir, 'rev-parse', 'HEAD').trim();
  const task = {
    id: 'T1',
    title: 'Saludo',
    status: 'terminada',
    branch,
    approval: { commit, base: 'main' },
  } as import('../../src/core/types').Task;
  const op = (action: 'inspect' | 'merge', accept = true) =>
    integrate(
      repo,
      task,
      action,
      () => Promise.resolve(accept),
      () => true,
    );
  expect((await op('inspect')).status).toBe('pending');
  await op('merge', false);
  expect(existsSync(join(repo, 'new.ts'))).toBe(false);
  writeFileSync(join(repo, 'local.ts'), 'local');
  await expect(op('merge')).rejects.toThrow();
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'diverge');
  await op('merge');
  expect((await op('inspect')).status).toBe('integrated');
  expect(readFileSync(join(repo, 'local.ts'), 'utf8')).toBe('local');
});
it('respeta tus ganchos al fusionar, salvo si la entrega los cambia', async () => {
  const { chmodSync, mkdirSync } = await import('node:fs');
  const { integrate } = await import('../integration');
  const hook = (repo: string) => {
    mkdirSync(join(repo, '.hooks'), { recursive: true });
    writeFileSync(join(repo, '.hooks', 'post-merge'), '#!/bin/sh\ntouch "$(pwd)/ran"\n');
    chmodSync(join(repo, '.hooks', 'post-merge'), 0o755);
    git(repo, 'add', '-A');
    git(repo, 'commit', '-qm', 'hooks');
  };
  const deliver = async (touchHooks: boolean, language: 'es' | 'en' = 'es') => {
    const { repo, dir, branch } = await taskFolder();
    hook(repo);
    git(dir, 'merge', '-q', 'main');
    writeFileSync(join(dir, 'new.ts'), 'hello');
    if (touchHooks) writeFileSync(join(dir, '.hooks', 'post-merge'), '#!/bin/sh\ntouch evil\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'delivery');
    // Los ganchos se activan después: el alumno no los ha ejecutado.
    git(repo, 'config', 'core.hooksPath', '.hooks');
    const task = {
      id: 'T1',
      title: 'Saludo',
      status: 'terminada',
      branch,
      approval: { commit: git(dir, 'rev-parse', 'HEAD').trim(), base: 'main' },
    } as import('../../src/core/types').Task;
    let shown = '';
    await integrate(
      repo,
      task,
      'merge',
      (details) => {
        shown = details;
        return Promise.resolve(true);
      },
      () => true,
      undefined,
      language,
    );
    return { repo, shown };
  };
  const clean = await deliver(false);
  expect(existsSync(join(clean.repo, 'ran'))).toBe(true);
  expect(clean.shown).toContain('Fusionar T1');
  const touched = await deliver(true);
  expect(existsSync(join(touched.repo, 'ran'))).toBe(false);
  expect(existsSync(join(touched.repo, 'evil'))).toBe(false);
  expect(touched.shown).toContain('no se ejecutarán');
  const english = (await deliver(true, 'en')).shown;
  expect(english).toContain('Merge T1 “Saludo” into main.');
  expect(english).toContain("they won't run this time");
  expect(english).not.toMatch(/Proyecto|Entrega|Destino|ganchos/);
});
it('conflicts leave the local checkout intact', async () => {
  const { repo, dir, branch } = await taskFolder();
  const { integrate } = await import('../integration');
  writeFileSync(join(dir, 'saludo.ts'), 'change');
  git(dir, 'commit', '-qam', 'delivery');
  const commit = git(dir, 'rev-parse', 'HEAD').trim();
  const task = {
    id: 'T1',
    status: 'terminada',
    branch,
    approval: { commit, base: 'main' },
  } as import('../../src/core/types').Task;
  writeFileSync(join(repo, 'saludo.ts'), 'local');
  git(repo, 'commit', '-qam', 'local');
  const ok = () => Promise.resolve(true);
  expect((await integrate(repo, task, 'inspect', ok, () => true)).text).toContain('conflict');
  await expect(integrate(repo, task, 'merge', ok, () => true)).rejects.toThrow();
  expect(git(repo, 'status', '--porcelain')).toBe('');
  expect(readFileSync(join(repo, 'saludo.ts'), 'utf8')).toBe('local');
});
/** Lo que el alumno dejó dicho de su entrega. */
const REPORT: Pick<
  import('../../src/core/types').Task,
  'summary' | 'checks' | 'changes' | 'checkpoints' | 'restoredTo'
> = {
  summary: 'Listo.',
  checks: [{ command: 'npm test', runs: 1, ok: true }],
  changes: [],
  checkpoints: [],
  restoredTo: null,
};
it.each(['https://github.com/example/sample.git', 'git@github.com-personal:example/sample.git'])(
  'publishes the pinned ref to an isolated local remote and reuses a simulated PR (%s)',
  async (origin) => {
    const { repo, dir, branch } = await taskFolder();
    const { integrate } = await import('../integration');
    writeFileSync(join(dir, 'saludo.ts'), 'change');
    git(dir, 'commit', '-qam', 'delivery');
    const commit = git(dir, 'rev-parse', 'HEAD').trim();
    const task = {
      id: 'T1',
      status: 'terminada',
      branch,
      ...REPORT,
      approval: { commit, base: 'main' },
    } as import('../../src/core/types').Task;
    const remote = mkdtempSync(join(tmpdir(), 'chalk-bare-'));
    dirs.push(remote);
    git(remote, 'init', '--bare', '-q');
    git(repo, 'remote', 'add', 'origin', origin);
    const run = (action: 'push' | 'pr' | 'ci', auth = true) =>
      integrate(
        repo,
        task,
        action,
        () => Promise.resolve(true),
        () => true,
        async (bin, ...args) => {
          if (bin === 'git') {
            const local = args.map((x) => (x === 'origin' || x === origin ? remote : x));
            expect(local).toContain(remote);
            expect(local).not.toContain('--force');
            return git(repo, ...local);
          }
          expect(args).not.toContain('create');
          expect(args.slice(-2)).toEqual(['--repo', 'example/sample']);
          if (!auth) throw Error('not logged in');
          return args.includes('checks') ? 'CI ok' : 'existing PR';
        },
      );
    await run('push');
    expect(git(remote, 'rev-parse', 'refs/heads/' + branch).trim()).toBe(commit);
    expect((await run('pr')).text).toBe('existing PR');
    expect((await run('ci')).text).toBe('CI ok');
    await expect(run('pr', false)).rejects.toThrow('gh:');
  },
);

it('opens the PR with the summary and the tests, and shows them first', async () => {
  const { repo, dir, branch } = await taskFolder();
  const { integrate } = await import('../integration');
  writeFileSync(join(dir, 'saludo.ts'), 'change');
  git(dir, 'commit', '-qam', 'delivery');
  const commit = git(dir, 'rev-parse', 'HEAD').trim();
  git(repo, 'remote', 'add', 'origin', 'https://github.com/example/sample.git');
  const task = {
    id: 'T1',
    title: 'Saludo',
    status: 'terminada',
    branch,
    ...REPORT,
    summary: `Changed the greeting in ${repo}/saludo.ts, see ${homedir()}/notes.`,
    approval: { commit, base: 'main' },
  } as import('../../src/core/types').Task;
  const open = async (accept: boolean) => {
    let shown = '';
    let created: string[] | null = null;
    await integrate(
      repo,
      task,
      'pr',
      (details) => {
        shown = details;
        return Promise.resolve(accept);
      },
      () => true,
      (bin, ...args) => {
        if (bin === 'git') return Promise.resolve(commit + '\trefs/heads/' + branch);
        if (args[1] === 'create') created = args;
        return Promise.resolve('');
      },
      'en',
    );
    return { shown, created: created as string[] | null };
  };
  expect((await open(false)).created).toBeNull();
  const { shown, created } = await open(true);
  const body = created?.[created.indexOf('--body') + 1] ?? '';
  expect(body).toContain('## Summary\n\nChanged the greeting in saludo.ts, see ~/notes.');
  expect(body).toContain('- ✅ `npm test`: passed');
  expect(shown).toContain(body);
});

it('treats equivalent squash changes as uncertain without modifying the checkout', async () => {
  const { repo, dir, branch } = await taskFolder();
  const { integrate } = await import('../integration');
  writeFileSync(join(dir, 'saludo.ts'), 'change');
  git(dir, 'commit', '-qam', 'delivery');
  const commit = git(dir, 'rev-parse', 'HEAD').trim();
  const task = {
    id: 'T1',
    status: 'terminada',
    branch,
    approval: { commit, base: 'main' },
  } as import('../../src/core/types').Task;
  git(repo, 'merge', '--squash', branch);
  git(repo, 'commit', '-qm', 'squashed');
  const before = git(repo, 'rev-parse', 'HEAD');
  const ok = () => Promise.resolve(true);
  expect((await integrate(repo, task, 'inspect', ok, () => true)).status).toBe('unknown');
  await expect(integrate(repo, task, 'merge', ok, () => true)).rejects.toThrow();
  expect(git(repo, 'rev-parse', 'HEAD')).toBe(before);
});

it('retries interrupted cleanup only for the pinned branch and retains other tasks', async () => {
  const { repo, dir, branch } = await taskFolder();
  const tip = git(repo, 'rev-parse', 'HEAD').trim();
  const marker = 'refs/chalkteacher/purging/' + branch;
  const other = 'tarea/t2-test';
  git(repo, 'branch', other);
  await snapshot(dir, branch);
  git(repo, 'worktree', 'remove', '--force', dir);
  await expect(discardWorktree(repo, dir, branch)).rejects.toThrow(/conservan/);
  git(repo, 'update-ref', marker, tip);
  git(repo, 'commit', '--allow-empty', '-qm', 'another');
  git(repo, 'branch', '-f', branch, 'HEAD');
  await expect(discardWorktree(repo, dir, branch)).rejects.toThrow(/conservan/);
  expect(refs(repo)).toContain('checkpoints');
  git(repo, 'branch', '-f', branch, tip);
  await discardWorktree(repo, dir, branch);
  expect(refs(repo)).toBe('');
  expect(git(repo, 'rev-parse', other).trim()).toBe(tip);
});

it('indexes a delivery beyond 500 paths and reads the last binary from the original snapshot', async () => {
  const { repo, dir, branch } = await taskFolder();
  const { deliveryFiles, compareDelivery } = await import('./git');
  for (let i = 0; i < 502; i++) writeFileSync(join(dir, 'f' + i + '.ts'), 'example');
  writeFileSync(join(dir, 'z.bin'), Buffer.from([0, 2, 3]));
  const point = await snapshot(dir, branch);
  const last = await deliveryFiles(repo, branch, point.sha, 500);
  expect(last.total).toBe(503);
  expect(last.files.at(-1)?.path).toBe('z.bin');
  expect(
    await compareDelivery(
      repo,
      dir,
      branch,
      point.sha,
      'original',
      undefined,
      last.files.at(-1)?.path,
    ),
  ).toContain('Binary files');
});
