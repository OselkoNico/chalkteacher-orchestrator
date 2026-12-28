import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { LiveEvent, RunResult, SandboxState, StartAgentRequest } from '../../src/core/live';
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
  // Los finales de línea, tal cual: Git para Windows los cambia de serie.
  git(dir, 'config', 'core.autocrlf', 'false');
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
  const start = (
    resume: StartAgentRequest['resume'] = null,
    tokenLimit: number | null = null,
    baseBranches: string[] = [],
    notes: string | null = null,
  ) =>
    manager.start({
      gate: false,
      teacher: false,
      taskId: 'T7',
      providerId: 'codex',
      branch: 'tarea/t7-saludo',
      prompt: 'Tarea T7: cambia el saludo',
      effort: 'media',
      model: null,
      tokenLimit,
      baseBranches,
      notes,
      resume,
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
      // La foto de la entrega, para poder volver a ella.
      snapshot: { sha: expect.stringMatching(/^[0-9a-f]{40}$/) },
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
    // Aprobada, sus puntos de control ya no hacen falta.
    expect(git(repo, 'for-each-ref', 'refs/chalkteacher/').trim()).toBe('');
  });

  /** Lo que pasa al empezar una tarea con el sandbox en ese estado. */
  async function startWith(
    sandbox: SandboxState,
    providerId: 'codex' | 'claude',
    reachable?: () => Promise<boolean>,
  ) {
    const repo = throwawayRepo();
    const root = mkdtempSync(join(tmpdir(), 'chalk-wt-'));
    dirs.push(root);
    const result = await new Promise<RunResult>((resolve) => {
      createAgentManager({
        worktreeRoot: root,
        repo: () => repo,
        onEvent: () => undefined,
        onDone: (_id, done) => resolve(done),
        sandbox: () => Promise.resolve(sandbox),
        ...(reachable ? { reachable } : {}),
      }).start({
        gate: false,
        teacher: false,
        taskId: 'T7',
        providerId,
        branch: 'tarea/t7-saludo',
        prompt: 'x',
        effort: 'media',
        model: null,
        tokenLimit: null,
        baseBranches: [],
        notes: null,
        resume: null,
      });
    });
    return { result, branches: git(repo, 'branch', '--list', 'tarea/*') };
  }

  it('sin sandbox, un alumno Claude no empieza y dice por qué', async () => {
    const { result, branches } = await startWith('missing', 'claude');
    expect(result.ok).toBe(false);
    expect(result.error).toContain('bubblewrap');
    expect(branches).toBe('');
  });

  it('en Windows no empieza Claude, ni Codex sin preparar su sandbox', async () => {
    const claude = await startWith('windows', 'claude');
    expect(claude.result.error).toContain('solo trabajan los alumnos Codex');
    const codex = await startWith('windows-setup', 'codex');
    expect(codex.result.error).toContain('preparar el sandbox de Codex');
    expect(claude.branches + codex.branches).toBe('');
  });

  it('en Windows, si el sandbox no llega a la carpeta, no gasta un turno', async () => {
    const { result } = await startWith('windows', 'codex', () => Promise.resolve(false));
    expect(result).toMatchObject({ ok: false, usage: null });
    expect(result.error).toContain('no llega a la carpeta');
  });

  it('una tarea larga deja su ficha en la carpeta, fuera del diff y de la rama', async () => {
    const { repo, manager, done, start } = setup();
    start(null, null, [], '# T7: cambia el saludo\n\n## Hecho\n');
    const result = await done;
    expect(result.files.map((f) => f.path)).toEqual(['saludo.ts']);
    const folder = manager.taskFolder('T7') ?? '';
    expect(readFileSync(join(folder, '.chalkteacher', 'T7.md'), 'utf8')).toContain('## Hecho');
    expect(await manager.patch('T7')).not.toContain('.chalkteacher');
    await manager.confirm('T7', 'T7: cambia el saludo');
    expect(git(repo, 'show', '--name-only', '--format=', 'tarea/t7-saludo').trim()).toBe(
      'saludo.ts',
    );
  });

  it('si se para a pedir permiso, lo entrega como petición con su sesión', async () => {
    const { done, start } = setup('permiso');
    start();
    const result = await done;
    expect(result).toMatchObject({
      ok: true,
      sessionId: 'hilo-1-de-prueba',
      permission: {
        tool: 'Bash',
        command: 'npm ci',
        reason: 'para pasar las pruebas',
        // El repositorio de prueba no tiene package.json: no se puede dar por bueno.
        what: expect.stringContaining('revísalo'),
      },
      summary: 'Cambié el saludo, pero faltan las dependencias.',
    });
    expect(result.permission?.trustedInstall).toBeUndefined();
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

  it('si intenta algo de la lista negra, el vigilante lo para en el acto', async () => {
    const { done, start } = setup('push');
    start();
    const result = await done;
    expect(result.ok).toBe(false);
    expect(result.error).toContain('Frenado por la lista negra');
    expect(result.error).toContain('git push');
  });

  it('lo que apruebas lo ejecuta la app (solo esa orden) y el alumno sigue sabiéndolo', async () => {
    const { done, start, events } = setup('resume');
    start({
      sessionId: 'hilo-1-de-prueba',
      permission: { tool: 'Bash', command: 'git status --short', reason: '', what: '' },
      instruction: null,
      feedback: null,
      restart: false,
    });
    const result = await done;
    expect(result.summary).toContain('La app ha ejecutado por ti: git status --short');
    expect(result.summary).toContain('Salió bien');
    expect(events).toContainEqual(
      expect.objectContaining({ kind: 'herramienta', target: 'git status --short' }),
    );
  });

  it('con otra instrucción no ejecuta lo que pidió y le pasa la instrucción', async () => {
    const { done, start, events } = setup('resume');
    start({
      sessionId: 'hilo-1-de-prueba',
      permission: { tool: 'Bash', command: 'git status --short', reason: '', what: '' },
      instruction: 'usa valibot en vez de zod',
      feedback: null,
      restart: false,
    });
    const result = await done;
    expect(result.summary).toContain('En su lugar, la persona te dice: usa valibot en vez de zod');
    expect(events.some((e) => e.kind === 'herramienta')).toBe(false);
  });

  it('al pedir cambios sigue su sesión con lo que pides y no ejecuta nada', async () => {
    const { done, start, events } = setup('resume');
    start({
      sessionId: 'hilo-1-de-prueba',
      permission: null,
      instruction: null,
      feedback: 'el botón tiene que ir a la derecha',
      restart: false,
    });
    const result = await done;
    expect(result.summary).toContain('pide cambios');
    expect(result.summary).toContain('el botón tiene que ir a la derecha');
    expect(events.some((e) => e.kind === 'herramienta')).toBe(false);
  });

  it('cuenta la sesión del CLI en cuanto empieza, antes de terminar', async () => {
    const { done, start, events } = setup();
    start();
    await done;
    // Antes que nada, con qué nivel se lanzó; luego lo primero que cuenta el CLI.
    expect(events[0]).toEqual({ kind: 'nivel', plan: { model: null, effort: 'media' } });
    expect(events[1]).toEqual({ kind: 'sesion', sessionId: 'hilo-1-de-prueba' });
  });

  it('tras cerrarse la app, «Reanudar» sigue su sesión diciéndole que se cortó', async () => {
    const { done, start } = setup('resume');
    start({
      sessionId: 'hilo-1-de-prueba',
      permission: null,
      instruction: null,
      feedback: null,
      restart: true,
    });
    const result = await done;
    expect(result.summary).toContain('La app se cerró mientras trabajabas');
  });

  it('una tarea que depende de otra aprobada empieza con su trabajo, no desde HEAD', async () => {
    const { repo, manager, done, start, events } = setup();
    git(repo, 'checkout', '-qb', 'tarea/t3-base');
    writeFileSync(join(repo, 'base.ts'), 'export const base = 1;\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-qm', 'T3');
    git(repo, 'checkout', '-q', 'main');
    start(null, null, ['tarea/t3-base']);
    await done;
    const folder = manager.taskFolder('T7');
    expect(folder).not.toBeNull();
    expect(readFileSync(join(folder ?? '', 'base.ts'), 'utf8')).toBe('export const base = 1;\n');
    expect(events).toContainEqual(
      expect.objectContaining({ kind: 'herramienta', target: 'tarea/t3-base' }),
    );
    // Lo de la base no cuenta como cambio del alumno: solo el saludo.
    expect((await manager.patch('T7')).includes('base.ts')).toBe(false);
  });

  it('si la rama de la que depende ya está fusionada, no la junta otra vez', async () => {
    const { repo, done, start, events } = setup();
    git(repo, 'branch', 'tarea/t3-base');
    start(null, null, ['tarea/t3-base']);
    await done;
    expect(events.some((e) => e.kind === 'herramienta' && e.target === 'tarea/t3-base')).toBe(
      false,
    );
  });

  it('si la rama de la que depende choca con HEAD, empieza sin ella y avisa', async () => {
    const { repo, manager, done, start, events } = setup();
    git(repo, 'checkout', '-qb', 'tarea/t3-base');
    writeFileSync(join(repo, 'saludo.ts'), "export const saludo = 'adiós';\n");
    git(repo, 'commit', '-qam', 'T3');
    git(repo, 'checkout', '-q', 'main');
    writeFileSync(join(repo, 'saludo.ts'), "export const saludo = 'buenas';\n");
    git(repo, 'commit', '-qam', 'otro cambio');
    start(null, null, ['tarea/t3-base']);
    await done;
    expect(events).toContainEqual(
      expect.objectContaining({ kind: 'aviso', text: expect.stringContaining('sin conflictos') }),
    );
    const folder = manager.taskFolder('T7') ?? '';
    expect(git(folder, 'status', '--porcelain')).not.toContain('UU');
  });

  it('una orden aprobada que no es simple no se ejecuta', async () => {
    const { done, start } = setup('resume');
    start({
      sessionId: 'hilo-1-de-prueba',
      permission: { tool: 'Bash', command: 'npm ci && git push', reason: '', what: '' },
      instruction: null,
      feedback: null,
      restart: false,
    });
    const result = await done;
    expect(result.summary).toContain('Falló');
    expect(result.summary).not.toContain('Salió bien');
  });

  it('al pasarse del presupuesto de tokens, se para y pide permiso para seguir', async () => {
    const { done, start } = setup();
    start(null, 100);
    const result = await done;
    expect(result).toMatchObject({
      ok: true,
      sessionId: 'hilo-1-de-prueba',
      permission: {
        tool: 'Presupuesto',
        what: 'Seguir trabajando aunque se pase del presupuesto de tokens de su tarea',
      },
    });
    expect(result.permission?.reason).toContain('490');
  });

  it('descartar borra su carpeta y su rama sin tocar tu copia', async () => {
    const { repo, manager, done, start } = setup();
    start();
    await done;
    await manager.discard('T7', 'tarea/t7-saludo');
    expect(git(repo, 'worktree', 'list')).not.toContain('T7');
    expect(git(repo, 'branch', '--list', 'tarea/t7-saludo').trim()).toBe('');
    expect(readFileSync(join(repo, 'saludo.ts'), 'utf8')).toBe("export const saludo = 'hola';\n");
  });

  it('sin repositorio elegido no lanza nada', async () => {
    const done = new Promise<RunResult>((resolve) => {
      createAgentManager({
        worktreeRoot: tmpdir(),
        repo: () => null,
        onEvent: () => undefined,
        onDone: (_id, result) => resolve(result),
      }).start({
        gate: false,
        teacher: false,
        taskId: 'T1',
        providerId: 'claude',
        branch: 'tarea/t1-x',
        prompt: 'x',
        effort: 'baja',
        model: null,
        tokenLimit: null,
        baseBranches: [],
        notes: null,
        resume: null,
      });
    });
    expect(await done).toMatchObject({
      ok: false,
      error: 'Elige primero el repositorio del proyecto.',
    });
  });
});
