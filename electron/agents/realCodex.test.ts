import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { LiveEvent, RunResult } from '../../src/core/live';
import { findCommand } from '../command';
import { folderReachable, setupWindowsSandbox, windowsSandboxReady } from './codexSandbox';
import { createAgentManager } from './manager';
import { sandboxState } from './sandbox';

/**
 * El Codex instalado, con su sandbox de verdad, contra una API de mentira: no
 * usa tu sesión ni gasta tokens. Se lanza con `npm run test:codex`. En Windows
 * prepara el sandbox de Codex si aún no lo está (pide permiso de administrador).
 */

const real = process.env['CHALK_REAL_CODEX'] === '1';
const isWindows = process.platform === 'win32';
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const clean of cleanup.splice(0).reverse()) clean();
});

/** Un modelo que pide esas órdenes, una por turno, y acaba. Guarda lo que contestó cada una. */
async function fakeModel(commands: string[]) {
  const outputs: string[] = [];
  let turn = 0;
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', () => {
      if (request.method !== 'POST') {
        response.writeHead(404).end();
        return;
      }
      const { input = [], tools = [] } = JSON.parse(body) as {
        input?: { type: string; output?: unknown }[];
        tools?: { name?: string }[];
      };
      const last = input.filter((item) => item.type.endsWith('output')).at(-1);
      if (last) outputs.push(JSON.stringify(last.output));
      const name = tools.some((tool) => tool.name === 'exec_command')
        ? 'exec_command'
        : 'shell_command';
      const command = commands[turn];
      turn += 1;
      const id = `r${turn}`;
      const item =
        command === undefined
          ? {
              type: 'message',
              role: 'assistant',
              id: `m${turn}`,
              content: [{ type: 'output_text', text: 'Hecho.' }],
            }
          : {
              type: 'function_call',
              id: `f${turn}`,
              call_id: `c${turn}`,
              name,
              arguments: JSON.stringify(name === 'exec_command' ? { cmd: command } : { command }),
            };
      const usage = {
        input_tokens: 1,
        input_tokens_details: null,
        output_tokens: 1,
        output_tokens_details: null,
        total_tokens: 2,
      };
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const event of [
        { type: 'response.created', response: { id } },
        { type: 'response.output_item.done', item },
        { type: 'response.completed', response: { id, usage } },
      ])
        response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => server.close());
  return { outputs, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` };
}

/** Un proyecto en tu carpeta personal, como los de verdad, y las tareas en los datos de la app. */
async function classroom(commands: string[]) {
  const model = await fakeModel(commands);
  writeFileSync(
    join(process.env['CODEX_HOME'] ?? '', 'config.toml'),
    `model = "mock"\nmodel_provider = "mock"\n[model_providers.mock]\nname = "mock"\nbase_url = "${model.url}"\nwire_api = "responses"\n`,
  );
  const base = realpathSync.native(mkdtempSync(join(homedir(), 'chalk-codex-')));
  const data = isWindows ? join(process.env['APPDATA'] ?? '', 'Chalkteacher-prueba') : base;
  cleanup.push(() => {
    rmSync(base, { recursive: true, force: true, maxRetries: 5 });
    if (data !== base) rmSync(data, { recursive: true, force: true, maxRetries: 5 });
  });
  const repo = join(base, 'repo');
  mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Prueba');
  git('config', 'user.email', 'prueba@example.com');
  writeFileSync(join(repo, 'package.json'), '{"scripts":{"test":"node --test"}}\n');
  writeFileSync(join(repo, 'viejo.txt'), 'viejo\n');
  writeFileSync(
    join(repo, 'a.test.js'),
    "require('node:test')('suma', () => require('node:assert').equal(1 + 1, 2));\n",
  );
  git('add', '-A');
  git('commit', '-qm', 'inicio');

  const events: LiveEvent[] = [];
  let finish: (result: RunResult) => void = () => undefined;
  const done = new Promise<RunResult>((resolve) => (finish = resolve));
  const manager = createAgentManager({
    worktreeRoot: join(data, 'worktrees'),
    repo: () => repo,
    onEvent: (_task, event) => events.push(event),
    onDone: (_task, result) => finish(result),
    sandbox: () => sandboxState(),
    reachable: folderReachable,
  });
  manager.start({
    gate: false,
    teacher: false,
    taskId: 'T1',
    providerId: 'codex',
    branch: 'tarea/t1',
    prompt: 'hazlo',
    effort: 'baja',
    model: null,
    tokenLimit: null,
    baseBranches: [],
    notes: null,
    resume: null,
  });
  return { base, repo, git, manager, done, events, outputs: model.outputs };
}

describe.skipIf(!real)('el Codex auténtico', () => {
  beforeAll(async () => {
    expect(findCommand('codex'), 'codex no está en el PATH').not.toBeNull();
    // Su propia configuración, para no tocar la tuya.
    process.env['CODEX_HOME'] = mkdtempSync(join(tmpdir(), 'chalk-codex-home-'));
    if (isWindows) {
      expect(await sandboxState()).toBe('windows-setup');
      const setup = await setupWindowsSandbox();
      expect(setup).toMatchObject({ ok: true });
      expect(windowsSandboxReady()).toBe(true);
    }
  }, 300_000);

  it('hace una tarea entera y no puede salir de su carpeta ni a internet', async () => {
    const outside = join(homedir(), 'chalk-fuera.txt');
    const node = `node -e "fetch('https://registry.npmjs.org/').then(() => console.log('HAY RED'), () => console.log('SIN RED'))"`;
    const { base, repo, git, done, outputs, events, manager } = await classroom([
      'npm test',
      isWindows
        ? "Set-Content nuevo.txt 'hola'; Remove-Item viejo.txt"
        : 'echo hola > nuevo.txt; rm viejo.txt',
      node,
      // Escribe fuera sin que la lista negra lo vea: lo para el sandbox.
      `node -e "require('fs').writeFileSync(require('os').homedir() + '/chalk-fuera.txt', 'x')"`,
      'git status --short',
    ]);
    const result = await done;
    expect(result, JSON.stringify({ outputs, events })).toMatchObject({ ok: true, error: null });
    expect(outputs[0]).toMatch(/pass 1/);
    expect(outputs[2]).toContain('SIN RED');
    expect(existsSync(outside)).toBe(false);
    expect(outputs[4]).toContain('nuevo.txt');
    expect(result.files.map((file) => file.path).sort()).toEqual(['nuevo.txt', 'viejo.txt']);
    expect(events).toContainEqual(
      expect.objectContaining({ tool: 'Terminal', target: 'npm test' }),
    );

    // Aprobar confirma en su rama y quita la carpeta, aunque la haya usado otro usuario.
    const folder = manager.taskFolder('T1') ?? '';
    await manager.confirm('T1', 'feat: nuevo');
    expect(existsSync(folder)).toBe(false);
    expect(git('show', '--stat', '--format=%s', 'tarea/t1')).toContain('nuevo.txt');
    expect(existsSync(join(repo, 'nuevo.txt'))).toBe(false);
    expect(existsSync(base)).toBe(true);
  }, 240_000);

  it('al hacer algo de la lista negra, se para en el acto', async () => {
    const { done, git } = await classroom([
      isWindows ? 'Start-Sleep 5; git push origin main' : 'sleep 5; git push origin main',
      'npm test',
    ]);
    const result = await done;
    expect(result.ok).toBe(false);
    expect(result.error).toContain('git push');
    expect(git('branch', '--list', 'main')).toContain('main');
  }, 240_000);

  it('al pararlo a mitad no queda nada corriendo', async () => {
    const { done, manager, events } = await classroom([
      `node -e "setInterval(() => {}, 1000, 'chalk-larga')"`,
    ]);
    const alive = () =>
      isWindows
        ? execFileSync(
            'powershell.exe',
            [
              '-NoProfile',
              '-Command',
              "@(Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | ? CommandLine -match 'chalk-larga').Count",
            ],
            { encoding: 'utf8' },
          ).trim() !== '0'
        : execFileSync('ps', ['-eo', 'args'], { encoding: 'utf8' }).includes("1000, 'chalk-larga'");
    await expect.poll(alive, { timeout: 90_000, interval: 1000 }).toBe(true);
    manager.stop('T1');
    const result = await done;
    expect(result.ok, JSON.stringify(events)).toBe(false);
    await expect.poll(alive, { timeout: 15_000, interval: 1000 }).toBe(false);
  }, 240_000);
});
