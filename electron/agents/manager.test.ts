import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { LiveEvent, RunResult } from '../../src/core/live';
import { createCodexParser } from './codex';
import { createAgentManager, type CliSpec } from './manager';

/**
 * Prueba de punta a punta en un repositorio desechable, con un Codex de
 * mentira que habla igual que el de verdad: rama aparte, eventos, cambios
 * reales, diff y confirmación.
 */

const FAKE = join(__dirname, 'fixtures', 'fake-codex.mjs');
const dirs: string[] = [];
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: GIT_ENV });
const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Prueba',
  GIT_AUTHOR_EMAIL: 'prueba@example.com',
  GIT_COMMITTER_NAME: 'Prueba',
  GIT_COMMITTER_EMAIL: 'prueba@example.com',
};

function throwawayRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'chalk-repo-'));
  dirs.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'saludo.ts'), "export const saludo = 'hola';\n");
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'inicio');
  return dir;
}

function setup(mode = 'ok') {
  const repo = throwawayRepo();
  const root = mkdtempSync(join(tmpdir(), 'chalk-wt-'));
  dirs.push(root);
  const fake: CliSpec = {
    command: process.execPath,
    args: () => [FAKE],
    parser: createCodexParser,
  };
  const events: LiveEvent[] = [];
  let resolveDone: (r: RunResult) => void = () => undefined;
  const done = new Promise<RunResult>((resolve) => (resolveDone = resolve));
  process.env['FAKE_MODE'] = mode;
  Object.assign(process.env, GIT_ENV);
  const manager = createAgentManager({
    worktreeRoot: root,
    repo: () => repo,
    onEvent: (_id, event) => events.push(event),
    onDone: (_id, result) => resolveDone(result),
    clis: { codex: fake, claude: fake },
  });
  const start = () =>
    manager.start({
      taskId: 'T7',
      providerId: 'codex',
      branch: 'tarea/t7-saludo',
      prompt: 'Tarea T7: cambia el saludo',
      effort: 'media',
      resume: null,
    });
  return { repo, manager, events, done, start };
}

afterEach(() => {
  delete process.env['FAKE_MODE'];
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('alumno real en un repositorio desechable', () => {
  it('trabaja en su rama, cuenta lo que hace y entrega cambios reales', async () => {
    const { repo, manager, events, done, start } = setup();
    start();
    const result = await done;

    expect(result).toMatchObject({
      ok: true,
      error: null,
      files: [{ path: 'saludo.ts', added: 1, removed: 1 }],
      usage: { inputTokens: 400, cachedTokens: 800, outputTokens: 90, costUsd: null },
    });
    expect(result.summary).toContain('Encargo: Tarea T7: cambia el saludo');
    expect(events).toContainEqual({
      kind: 'herramienta',
      tool: 'Editar',
      target: 'saludo.ts',
      detail: 'cambiado',
    });
    // Tu copia de trabajo no se toca.
    expect(readFileSync(join(repo, 'saludo.ts'), 'utf8')).toBe("export const saludo = 'hola';\n");

    const patch = await manager.patch('T7');
    expect(patch).toContain("+export const saludo = 'hola, Osel';");

    await manager.confirm('T7', 'T7: cambia el saludo');
    expect(git(repo, 'log', '-1', '--format=%s', 'tarea/t7-saludo').trim()).toBe(
      'T7: cambia el saludo',
    );
    expect(git(repo, 'show', 'tarea/t7-saludo:saludo.ts')).toContain('hola, Osel');
    expect(git(repo, 'worktree', 'list')).not.toContain('T7');
  });

  it('si se para a pedir permiso, lo entrega como petición con su sesión', async () => {
    const { done, start } = setup('permiso');
    start();
    const result = await done;
    expect(result).toMatchObject({
      ok: true,
      sessionId: 'hilo-1-de-prueba',
      permission: { tool: 'Bash', command: 'npm ci', reason: 'para pasar las pruebas' },
      summary: 'Cambié el saludo, pero faltan las dependencias.',
    });
  });

  it('si el CLI falla, explica por qué y no entrega nada', async () => {
    const { done, start } = setup('fail');
    start();
    expect(await done).toMatchObject({
      ok: false,
      error: 'Has llegado al límite de uso',
      files: [],
    });
  });

  it('se puede parar a mitad', async () => {
    const { manager, done, start } = setup('slow');
    start();
    expect(manager.isRunning('T7')).toBe(true);
    await new Promise((r) => setTimeout(r, 300));
    manager.stop('T7');
    expect(await done).toMatchObject({ ok: false, error: 'Parado por ti.' });
    expect(manager.isRunning('T7')).toBe(false);
  });

  it('sin repositorio elegido no lanza nada', async () => {
    const done = new Promise<RunResult>((resolve) => {
      createAgentManager({
        worktreeRoot: tmpdir(),
        repo: () => null,
        onEvent: () => undefined,
        onDone: (_id, result) => resolve(result),
      }).start({
        taskId: 'T1',
        providerId: 'claude',
        branch: 'tarea/t1-x',
        prompt: 'x',
        effort: 'baja',
        resume: null,
      });
    });
    expect(await done).toMatchObject({
      ok: false,
      error: 'Elige primero el repositorio del proyecto.',
    });
  });
});
