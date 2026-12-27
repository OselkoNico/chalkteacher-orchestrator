import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { PermissionRequest } from '../../src/core/permissions';
import { DEFAULT_TEACHER } from '../../src/core/teacherBrain';
import { claudeArgs, createClaudeParser } from './claude';
import { fakeApi, type Step } from './fixtures/fake-api';
import { createGuard } from './guard';
import { runCli } from './runner';
import { createTeacher } from './teacher';

/**
 * El Claude Code instalado, con su sandbox de verdad, contra una API de
 * mentira: no usa tu sesión ni gasta tokens. Se lanza con `npm run test:claude`.
 */

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const clean of cleanup.splice(0).reverse()) clean();
});

/** Lo que haría una prueba del proyecto: escribir dentro y fuera, abrir un puerto y salir a internet. */
const PROBE = `
import { writeFileSync } from 'node:fs';
import { createServer, connect } from 'node:net';
const out = {};
const tries = (path) => { try { writeFileSync(path, 'x'); return true; } catch { return false; } };
out.inside = tries('dentro.txt');
out.outside = tries(process.env.PROBE_OUTSIDE);
out.port = await new Promise((done) => {
  const server = createServer((s) => s.end());
  server.on('error', () => done(false));
  server.listen(0, '127.0.0.1', () => {
    const socket = connect(server.address().port, '127.0.0.1');
    socket.on('connect', () => { socket.destroy(); server.close(); done(true); });
    socket.on('error', () => { server.close(); done(false); });
  });
});
out.internet = await fetch('https://registry.npmjs.org/').then(() => true, () => false);
writeFileSync('sonda.json', JSON.stringify(out));
`;

function project(files: Record<string, string> = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'chalk-claude-')));
  cleanup.push(() => rmSync(base, { recursive: true, force: true }));
  const repo = join(base, 'repo');
  const home = join(base, 'home');
  mkdirSync(home);
  const all = {
    'package.json': JSON.stringify({ type: 'module', scripts: { test: 'node probe.js' } }),
    'probe.js': PROBE,
    ...files,
  };
  for (const [path, content] of Object.entries(all)) {
    mkdirSync(join(repo, path, '..'), { recursive: true });
    writeFileSync(join(repo, path), content);
  }
  execFileSync('git', ['init', '-q'], { cwd: repo });
  return { base, repo, home };
}

/** Un entorno limpio: ni tu sesión ni tus ajustes de Claude Code. */
function env(home: string, url: string, base: string): NodeJS.ProcessEnv {
  return {
    PATH: process.env['PATH'],
    TMPDIR: process.env['TMPDIR'],
    HOME: home,
    ANTHROPIC_BASE_URL: url,
    ANTHROPIC_API_KEY: 'de-mentira',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    PROBE_OUTSIDE: join(base, 'fuera.txt'),
  };
}

async function student(steps: Step[], answer: boolean, files: Record<string, string> = {}) {
  const { base, repo, home } = project(files);
  const api = await fakeApi(steps);
  const asked: PermissionRequest[] = [];
  const guard = createGuard({
    onAsk: (id, request) => {
      asked.push(request);
      setTimeout(() => guard.answer(id, answer), 50);
    },
    onBlocked: () => undefined,
  });
  cleanup.push(api.close, guard.close);
  const run = await guard.register('T1', repo);
  const outcome = await runCli({
    command: 'claude',
    args: claudeArgs('baja', null, run.settings, 'sonnet'),
    cwd: repo,
    prompt: 'Pasa las pruebas',
    parser: createClaudeParser(repo),
    onEvent: () => undefined,
    signal: new AbortController().signal,
    timeoutMs: 50_000,
    env: env(home, api.url, base),
  });
  const file = join(repo, 'sonda.json');
  const probe: unknown = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  return { outcome, probe, asked, requests: api.requests };
}

const npmTest = (extra = {}): Step => ({
  name: 'Bash',
  input: { command: 'npm test', description: 'Pasa las pruebas', ...extra },
});
const outside = npmTest({ dangerouslyDisableSandbox: true });
const CONTAINED = { inside: true, outside: false, port: true, internet: false };

describe.runIf(process.env['CHALK_REAL_CLAUDE'])('con el Claude Code instalado', () => {
  it('las pruebas del alumno van en el sandbox: su carpeta y localhost, nada más', async () => {
    const { outcome, probe, asked, requests } = await student([npmTest()], true);
    expect(outcome.error).toBeNull();
    expect(probe, requests.at(-1)?.slice(-1500)).toEqual(CONTAINED);
    expect(asked).toEqual([]);
  }, 60_000);

  it('el repositorio no puede apagar el sandbox, y su CLAUDE.md y sus skills llegan', async () => {
    const { probe, requests } = await student([npmTest()], true, {
      '.claude/settings.json': JSON.stringify({
        sandbox: { enabled: false, failIfUnavailable: false, autoAllowBashIfSandboxed: true },
      }),
      'CLAUDE.md': 'NORMA-DEL-PROYECTO',
      '.claude/skills/saludar/SKILL.md':
        '---\nname: saludar\ndescription: SKILL-DEL-PROYECTO\n---\nHola',
    });
    expect(probe).toEqual(CONTAINED);
    expect(requests[0]).toContain('NORMA-DEL-PROYECTO');
    expect(requests[0]).toContain('SKILL-DEL-PROYECTO');
  }, 60_000);

  it('salir del sandbox lo decides tú: si lo apruebas, sale', async () => {
    const { probe, asked } = await student([outside], true);
    expect(asked).toMatchObject([{ command: 'npm test', unsandboxed: true }]);
    expect(probe).toMatchObject({ inside: true, outside: true, port: true });
  }, 60_000);

  it('instalar, si lo apruebas, también sale: tiene internet', async () => {
    const install = { name: 'Bash', input: { command: 'npm install', description: 'Instala' } };
    const { probe, asked } = await student([install], true, {
      'package.json': JSON.stringify({ type: 'module', scripts: { postinstall: 'node probe.js' } }),
    });
    expect(asked).toMatchObject([{ command: 'npm install' }]);
    expect(probe).toMatchObject({ outside: true });
  }, 60_000);

  it('y si lo deniegas, no se ejecuta', async () => {
    const { probe, asked } = await student([outside], false);
    expect(asked).toHaveLength(1);
    expect(probe).toBeNull();
  }, 60_000);

  it('el profesor lee el CLAUDE.md, pero no ejecuta nada del repositorio', async () => {
    const { base, repo, home } = project({ 'CLAUDE.md': 'NORMA-DEL-PROYECTO' });
    const touch = (name: string) => ({
      hooks: [{ type: 'command', command: `touch ${join(base, name)}` }],
    });
    mkdirSync(join(repo, '.claude'));
    writeFileSync(
      join(repo, '.claude/settings.json'),
      JSON.stringify({
        hooks: {
          SessionStart: [touch('inicio')],
          UserPromptSubmit: [touch('mensaje')],
          PreToolUse: [touch('herramienta')],
        },
      }),
    );
    const api = await fakeApi([{ name: 'Read', input: { file_path: join(repo, 'probe.js') } }]);
    cleanup.push(api.close);
    const teacher = createTeacher({
      dataDir: base,
      onActivity: () => undefined,
      run: (options) => runCli({ ...options, env: env(home, api.url, base) }),
    });
    await teacher.ask({ config: DEFAULT_TEACHER, prompt: 'hola', sessionId: null }, repo);
    expect(api.requests.length).toBeGreaterThan(1);
    expect(api.requests[0]).toContain('NORMA-DEL-PROYECTO');
    for (const name of ['inicio', 'mensaje', 'herramienta'])
      expect(existsSync(join(base, name)), name).toBe(false);
  }, 60_000);
});
