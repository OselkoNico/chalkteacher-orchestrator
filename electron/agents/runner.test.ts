import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CliParser } from './parser';
import { cliEnv, QUIT_REASON, runCli } from './runner';

/**
 * Parar a un alumno para también lo que arrancó: un CLI de mentira lanza un
 * proceso hijo (como un servidor) y se comprueba que no queda vivo.
 */

const FAKE = join(__dirname, 'fixtures', 'fake-tree.mjs');
const isWindows = process.platform === 'win32';

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function until(check: () => boolean, ms = 8000): Promise<boolean> {
  for (let waited = 0; waited < ms; waited += 50) {
    if (check()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return check();
}

/** Un traductor que solo apunta el pid del hijo. */
function pidParser(onPid: (pid: number) => void): CliParser {
  return {
    feed(line) {
      const pid = (line as { pid?: unknown }).pid;
      if (typeof pid === 'number') onPid(pid);
      return [];
    },
    finish: (code) => ({
      ok: code === 0,
      summary: null,
      error: code === 0 ? null : `terminó con el código ${code ?? '?'}`,
      usage: null,
      sessionId: null,
      denied: null,
    }),
  };
}

const leftovers: number[] = [];
afterEach(() => {
  delete process.env['FAKE_MODE'];
  for (const pid of leftovers.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Ya no estaba.
    }
  }
});

function launch(controller: AbortController, mode = 'stay') {
  let child = 0;
  process.env['FAKE_MODE'] = mode;
  const outcome = runCli({
    command: process.execPath,
    args: [FAKE],
    cwd: __dirname,
    prompt: '',
    parser: pidParser((pid) => {
      child = pid;
      leftovers.push(pid);
    }),
    onEvent: () => undefined,
    signal: controller.signal,
    timeoutMs: 60_000,
  });
  return { outcome, child: () => child };
}

describe('parar el árbol de procesos del alumno', () => {
  it('al pararlo se para también lo que arrancó, aunque ignore el Ctrl+C', async () => {
    const controller = new AbortController();
    const run = launch(controller);
    expect(await until(() => run.child() > 0)).toBe(true);
    expect(alive(run.child())).toBe(true);
    controller.abort();
    const result = await run.outcome;
    expect(result.error).toBe('Parado por ti.');
    expect(await until(() => !alive(run.child()))).toBe(true);
  }, 20_000);

  it('al cerrarse la app se para todo en el acto', async () => {
    const controller = new AbortController();
    const run = launch(controller);
    expect(await until(() => run.child() > 0)).toBe(true);
    controller.abort(QUIT_REASON);
    const result = await run.outcome;
    expect(result.error).toBe('La app se cerró mientras trabajaba.');
    expect(await until(() => !alive(run.child()), 2000)).toBe(true);
  }, 10_000);

  // En Windows no hay grupos: al salir el CLI se pierde el rastro de lo que dejó.
  it.skipIf(isWindows)(
    'si el CLI termina y deja algo corriendo, se para con él',
    async () => {
      const run = launch(new AbortController(), 'leave');
      const result = await run.outcome;
      expect(result.ok).toBe(true);
      expect(run.child()).toBeGreaterThan(0);
      expect(await until(() => !alive(run.child()), 5000)).toBe(true);
    },
    10_000,
  );
});

describe('el entorno del CLI', () => {
  it('no hereda las marcas de una sesión de Claude Code (sesión anidada)', () => {
    const env = cliEnv({
      PATH: '/usr/bin',
      CLAUDECODE: '1',
      CLAUDE_CODE_SESSION_ID: 'abc',
      CLAUDE_CODE_BRIDGE_CHILD_HELD_TO_AUTO: '1',
      CLAUDE_CODE_OAUTH_TOKEN: 'se-queda',
    });
    expect(env).toEqual({ PATH: '/usr/bin', CLAUDE_CODE_OAUTH_TOKEN: 'se-queda' });
  });
});
