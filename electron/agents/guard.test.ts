import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { PermissionRequest } from '../../src/core/permissions';
import { approvedArgv } from './approved';
import { createGuard, hookSettings } from './guard';

/**
 * El guardia de verdad, con su servidor en 127.0.0.1, llamado igual que lo
 * llama Claude Code desde su hook PreToolUse.
 */

const dirs: string[] = [];
const guards: ReturnType<typeof createGuard>[] = [];

function setup() {
  const cwd = mkdtempSync(join(tmpdir(), 'chalk-guard-'));
  dirs.push(cwd);
  writeFileSync(
    join(cwd, 'package.json'),
    JSON.stringify({ scripts: { test: 'vitest run', deploy: 'git push' } }),
  );
  const asked: PermissionRequest[] = [];
  const blocked: string[] = [];
  const guard = createGuard({
    onAsk: (_id, request) => asked.push(request),
    onBlocked: (_id, text) => blocked.push(text),
    askTimeoutMs: 2000,
  });
  guards.push(guard);
  return { cwd, guard, asked, blocked };
}

function urlOf(settings: string): string {
  const parsed = JSON.parse(settings) as {
    hooks: { PreToolUse: { hooks: { url: string }[] }[] };
  };
  return parsed.hooks.PreToolUse[0]?.hooks[0]?.url ?? '';
}

async function call(
  url: string,
  tool: string,
  input: Record<string, unknown>,
  event = 'PreToolUse',
) {
  const res = await fetch(url, {
    method: 'POST',
    body: JSON.stringify({ hook_event_name: event, tool_name: tool, tool_input: input }),
  });
  return (await res.json()) as {
    hookSpecificOutput?: {
      permissionDecision: string;
      permissionDecisionReason: string;
      updatedInput?: Record<string, unknown>;
      decision?: { behavior: string };
    };
  };
}

afterEach(() => {
  for (const guard of guards.splice(0)) guard.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('el guardia de Claude Code', () => {
  it('niega la lista negra, también escondida en un script de package.json', async () => {
    const { cwd, guard, blocked } = setup();
    const run = await guard.register('T1', cwd);
    const url = urlOf(run.settings);
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/hook\/[a-f0-9]{64}$/);

    const push = await call(url, 'Bash', { command: 'git push origin main' });
    expect(push.hookSpecificOutput?.permissionDecision).toBe('deny');
    const deploy = await call(url, 'Bash', { command: 'npm run deploy' });
    expect(deploy.hookSpecificOutput?.permissionDecisionReason).toContain('«deploy»');
    const hook = await call(url, 'Write', { file_path: join(cwd, '.husky/pre-commit') });
    expect(hook.hookSpecificOutput?.permissionDecision).toBe('deny');
    expect(run.denied('git push origin main')).toBe(true);
    expect(blocked).toHaveLength(3);
    run.release();
  });

  it('lo normal no opina: mandan las reglas de Claude Code', async () => {
    const { cwd, guard } = setup();
    const run = await guard.register('T1', cwd);
    expect(await call(urlOf(run.settings), 'Bash', { command: 'npm test' })).toEqual({});
    expect(await call(urlOf(run.settings), 'Edit', { file_path: join(cwd, 'a.ts') })).toEqual({});
    expect(run.calls()).toBe(2);
  });

  it('una consulta que la lista negra deja pasar, la aprueba sin preguntar', async () => {
    const { cwd, guard } = setup();
    const run = await guard.register('T1', cwd);
    for (const command of ['git --no-optional-locks diff README.md', 'shasum -a 256 README.md']) {
      const answer = await call(urlOf(run.settings), 'Bash', { command });
      expect(answer.hookSpecificOutput?.permissionDecision).toBe('allow');
    }
  });

  it('instalar espera tu respuesta en vivo', async () => {
    const { cwd, guard, asked } = setup();
    const run = await guard.register('T1', cwd);
    const pending = call(urlOf(run.settings), 'Bash', {
      command: 'npm i zod',
      description: 'Falta zod',
    });
    await new Promise((r) => setTimeout(r, 100));
    expect(asked).toEqual([
      { tool: 'Bash', command: 'npm i zod', reason: 'Falta zod', what: 'Instalar «zod» con npm' },
    ]);
    expect(guard.answer('T1', true)).toBe(true);
    expect((await pending).hookSpecificOutput?.permissionDecision).toBe('allow');

    const denied = call(urlOf(run.settings), 'Bash', { command: 'pip install x' });
    await new Promise((r) => setTimeout(r, 100));
    guard.answer('T1', false);
    expect((await denied).hookSpecificOutput?.permissionDecision).toBe('deny');
    // Lo has denegado tú: al acabar su turno no se vuelve a preguntar.
    expect(run.refused('pip install x')).toBe(true);
    expect(run.refused('npm i zod')).toBe(false);
  });

  it('el sandbox va encendido, cerrado y sin aprobar nada por su cuenta', async () => {
    const { cwd, guard } = setup();
    const { settings } = await guard.register('T1', cwd);
    const { sandbox } = JSON.parse(settings) as { sandbox: Record<string, unknown> };
    expect(sandbox).toMatchObject({
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: false,
      // Sin su dirección en la lista, Claude Code no llega al guardia y lo bloquea todo.
      network: { strictAllowlist: true, allowedDomains: [new URL(urlOf(settings)).host] },
    });
  });

  it('salir del sandbox se pregunta, y se confirma solo lo aprobado y una vez', async () => {
    const { cwd, guard, asked } = setup();
    const run = await guard.register('T1', cwd);
    const url = urlOf(run.settings);
    const input = { command: 'npm test', dangerouslyDisableSandbox: true };
    expect(await call(url, 'Bash', input, 'PermissionRequest')).toEqual({});

    const pending = call(url, 'Bash', input);
    await new Promise((r) => setTimeout(r, 100));
    expect(asked[0]).toMatchObject({ command: 'npm test', unsandboxed: true });
    guard.answer('T1', true);
    expect((await pending).hookSpecificOutput?.updatedInput).toEqual(input);
    const other = { ...input, command: 'npm run otro' };
    expect(await call(url, 'Bash', other, 'PermissionRequest')).toEqual({});
    const confirmed = await call(url, 'Bash', input, 'PermissionRequest');
    expect(confirmed.hookSpecificOutput?.decision).toEqual({ behavior: 'allow' });
    expect(await call(url, 'Bash', input, 'PermissionRequest')).toEqual({});

    // La lista negra manda igual, y una consulta se queda dentro sin preguntar.
    const push = await call(url, 'Bash', { ...input, command: 'git push' });
    expect(push.hookSpecificOutput?.permissionDecision).toBe('deny');
    const status = await call(url, 'Bash', { ...input, command: 'git status' });
    expect(status.hookSpecificOutput?.updatedInput).toMatchObject({
      dangerouslyDisableSandbox: false,
    });
    expect(asked).toHaveLength(1);
  });

  it('lo aprobado sale del sandbox solo si necesita internet', async () => {
    const { cwd, guard } = setup();
    const url = urlOf((await guard.register('T1', cwd)).settings);
    for (const [command, outside] of [
      ['npm i zod', true],
      ['git fetch', true],
      ['npx vite preview', true],
      ['python3 -m http.server', false],
    ] as const) {
      const pending = call(url, 'Bash', { command });
      await new Promise((r) => setTimeout(r, 50));
      guard.answer('T1', true);
      const answer = (await pending).hookSpecificOutput;
      expect(answer?.updatedInput, command).toEqual({
        command,
        dangerouslyDisableSandbox: outside,
      });
    }
  });

  it('una pregunta a la vez: la segunda se niega y la respuesta es para la primera', async () => {
    const { cwd, guard, asked } = setup();
    const url = urlOf((await guard.register('T1', cwd)).settings);
    const first = call(url, 'Bash', { command: 'npm i zod' });
    await new Promise((r) => setTimeout(r, 100));
    const second = await call(url, 'Bash', { command: 'npm i otro' });
    expect(second.hookSpecificOutput?.permissionDecision).toBe('deny');
    guard.answer('T1', true);
    expect((await first).hookSpecificOutput?.permissionDecision).toBe('allow');
    expect(asked.map((r) => r.command)).toEqual(['npm i zod']);
  });

  it('una orden que no cabe entera llega marcada como cortada', async () => {
    const { cwd, guard, asked } = setup();
    const url = urlOf((await guard.register('T1', cwd)).settings);
    const pending = call(url, 'Bash', { command: `npm ci${' '.repeat(400)}&& npm i zod` });
    await new Promise((r) => setTimeout(r, 100));
    expect(asked[0]?.command).toMatch(/^npm ci .*…$/);
    expect(asked[0]?.command.length).toBeLessThanOrEqual(300);
    guard.answer('T1', false);
    await pending;
  });

  it('leer o listar fuera de su carpeta se pregunta, con cualquier herramienta', async () => {
    const { cwd, guard, asked } = setup();
    const url = urlOf((await guard.register('T1', cwd)).settings);
    for (const [tool, input] of [
      ['Bash', { command: 'cat /etc/hosts' }],
      ['Glob', { pattern: '/etc/*' }],
      ['Read', { file_path: '/etc/hosts' }],
    ] as const) {
      const pending = call(url, tool, input);
      await new Promise((r) => setTimeout(r, 50));
      guard.answer('T1', false);
      expect((await pending).hookSpecificOutput?.permissionDecision, tool).toBe('deny');
    }
    expect(asked).toHaveLength(3);
    expect(asked[0]?.what).toContain('Leer fuera de su carpeta');
  });

  it('con otra instrucción, se le niega y se le dice qué hacer en su lugar', async () => {
    const { cwd, guard } = setup();
    const run = await guard.register('T1', cwd);
    const pending = call(urlOf(run.settings), 'Bash', { command: 'npm i zod' });
    await new Promise((r) => setTimeout(r, 100));
    guard.answer('T1', false, 'usa valibot en vez de zod');
    const answer = (await pending).hookSpecificOutput;
    expect(answer?.permissionDecision).toBe('deny');
    expect(answer?.permissionDecisionReason).toContain('usa valibot en vez de zod');
  });

  it('sin respuesta a tiempo, se niega', async () => {
    const { cwd, guard } = setup();
    const run = await guard.register('T1', cwd);
    const answer = await call(urlOf(run.settings), 'Bash', { command: 'brew install jq' });
    expect(answer.hookSpecificOutput?.permissionDecision).toBe('deny');
    // Nadie contestó: al acabar se puede volver a pedir.
    expect(run.refused('brew install jq')).toBe(false);
  });

  it('sin la clave de la tarea no contesta', async () => {
    const { cwd, guard } = setup();
    const run = await guard.register('T1', cwd);
    const wrong = urlOf(run.settings).replace(/[a-f0-9]{64}$/, 'f'.repeat(64));
    expect((await fetch(wrong, { method: 'POST', body: '{}' })).status).toBe(404);
    run.release();
    expect((await fetch(urlOf(run.settings), { method: 'POST', body: '{}' })).status).toBe(404);
  });

  it('si el guardia no contesta, Claude Code bloquea la herramienta', () => {
    const settings = JSON.parse(hookSettings('http://127.0.0.1:1/hook/x')) as {
      hooks: { PreToolUse: { matcher: string; hooks: { onFailure: string }[] }[] };
    };
    expect(settings.hooks.PreToolUse[0]?.hooks[0]?.onFailure).toBe('block');
    expect(settings.hooks.PreToolUse[0]?.matcher).toContain('Bash');
  });
});

describe('órdenes aprobadas', () => {
  it('solo una orden simple que la lista negra deja', () => {
    expect(approvedArgv('npm ci', '/tmp/t1')).toEqual(['npm', 'ci']);
    expect(approvedArgv('npm i zod@4.1.0', '/tmp/t1')).toEqual(['npm', 'i', 'zod@4.1.0']);
    expect(typeof approvedArgv('npm ci && git push', '/tmp/t1')).toBe('string');
    expect(typeof approvedArgv('npm i $(cat x)', '/tmp/t1')).toBe('string');
    expect(typeof approvedArgv('git push', '/tmp/t1')).toBe('string');
    expect(typeof approvedArgv('npm i -g x', '/tmp/t1')).toBe('string');
  });

  it('en Windows, lo mismo con sus rutas; un cmdlet no es un programa', () => {
    const argv = (command: string) => approvedArgv(command, 'C:\\aula\\T1', true);
    expect(argv('npm ci')).toEqual(['npm', 'ci']);
    expect(argv('npm install .\\paquetes\\a')).toEqual(['npm', 'install', '.\\paquetes\\a']);
    for (const command of [
      'npm ci; git push',
      'npm ci & git push',
      'iex "npm ci"',
      'Start-Process npm',
      'git push',
      'Remove-Item C:\\x',
    ])
      expect(typeof argv(command), command).toBe('string');
  });
});
