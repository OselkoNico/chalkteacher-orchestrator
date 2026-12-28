import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { LiveEventSchema, type LiveEvent } from '../../src/core/live';
import type { CliParser, Watched } from './parser';
import { launchable } from '../command';
import { texts } from '../language';

/**
 * Lanza un CLI sin shell (los argumentos van tal cual, nada se interpreta),
 * le pasa el encargo por la entrada estándar y lee su salida línea a línea.
 *
 * El CLI va en su propio grupo de procesos: así, al pararlo, se para también
 * todo lo que haya arrancado (servidores, tests, watchers) y no queda nada
 * suelto gastando CPU o puertos. Al terminar el CLI se para lo que dejó vivo.
 */

/** Abortar con este motivo es «la app se cierra»: se para todo ya, sin esperar. */
export const QUIT_REASON = 'salir';

const isWindows = process.platform === 'win32';

/**
 * Manda una señal al CLI y a todo lo que arrancó. En macOS y Linux, a su grupo
 * de procesos (pid negativo); en Windows no hay grupos: taskkill /T recorre el
 * árbol. Devuelve false si ya no quedaba nadie.
 */
export function killTree(
  pid: number | undefined,
  signal: NodeJS.Signals,
  groupOnly = false,
): boolean {
  if (!pid) return false;
  if (isWindows) {
    try {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  }
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    // ESRCH: el grupo ya no existe. Por si no llegó a crearse, al menos el propio proceso
    // (nunca si ya salió: su pid podría ser ya de otro programa).
    if (groupOnly) return false;
    try {
      process.kill(pid, signal);
      return true;
    } catch {
      return false;
    }
  }
}

/** Los grupos de CLI vivos, para pararlos todos de golpe si la app se cierra de repente. */
const alive = new Set<ChildProcess>();

/** Para en el acto todos los CLI y lo que arrancaron. Síncrono: vale al salir del proceso. */
export function killAllTrees(): void {
  for (const child of alive) killTree(child.pid, 'SIGTERM');
}

export interface RunOptions {
  command: string;
  args: string[];
  cwd: string;
  prompt: string;
  parser: CliParser;
  onEvent: (event: LiveEvent) => void;
  signal: AbortSignal;
  /** Tiempo máximo de la tarea. Al pasarlo se para el CLI. */
  timeoutMs: number;
  env?: NodeJS.ProcessEnv;
  /**
   * El vigilante: mira cada orden y archivo que cuenta el CLI. Si devuelve un
   * motivo, se para el CLI en el acto (la lista negra no se salta).
   */
  inspect?: (watched: Watched) => Promise<string | null>;
  /** El pid del CLI en cuanto arranca: de él cuelga todo lo que lance (servidores, pruebas). */
  onSpawn?: (pid: number) => void;
}

export type RunOutcome = ReturnType<CliParser['finish']>;

/** Lo último que escribió el CLI en stderr, por si hay que explicar un fallo. */
const STDERR_TAIL = 4000;

export function runCli(options: RunOptions): Promise<RunOutcome> {
  const { command, args, cwd, prompt, parser, onEvent, signal, timeoutMs } = options;

  return new Promise((resolve) => {
    let stderr = '';
    let settled = false;
    let stopReason: string | null = null;

    // En Windows, la ruta completa y sin pasar por el `.cmd` de npm (electron/command.ts).
    const real = launchable(command, args);
    if (!real) {
      resolve({
        ok: false,
        summary: null,
        error: texts().cli.notFound(command),
        usage: null,
        sessionId: null,
        denied: null,
      });
      return;
    }
    const child = spawn(real.command, real.args, {
      cwd,
      env: options.env ?? cliEnv(process.env),
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      // Su propio grupo de procesos (en Windows abriría otra consola: allí se usa taskkill /T).
      detached: !isWindows,
    });
    alive.add(child);
    if (child.pid) options.onSpawn?.(child.pid);

    const finish = (outcome: RunOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      resolve(outcome);
    };

    let exited = false;
    const stop = (reason: string, now = false) => {
      if (stopReason !== null && !now) return;
      stopReason ??= reason;
      if (now) {
        killTree(child.pid, 'SIGTERM');
        return;
      }
      // Primero se le pide que pare con cortesía (a él y a lo suyo); si no, se le obliga.
      killTree(child.pid, 'SIGINT');
      setTimeout(() => {
        if (!exited) killTree(child.pid, 'SIGTERM');
      }, 5000).unref();
      setTimeout(() => {
        if (!exited) killTree(child.pid, 'SIGKILL');
      }, 10_000).unref();
    };
    const onAbort = () =>
      signal.reason === QUIT_REASON ? stop(texts().cli.closed, true) : stop(texts().cli.stopped);
    const timer = setTimeout(
      () => stop(texts().cli.timeout(Math.round(timeoutMs / 60_000))),
      timeoutMs,
    );
    signal.addEventListener('abort', onAbort);
    if (signal.aborted) onAbort();

    child.on('error', (error: NodeJS.ErrnoException) => {
      alive.delete(child);
      const message =
        error.code === 'ENOENT'
          ? texts().cli.notFound(command)
          : texts().cli.launch(command, error.message);
      finish({
        ok: false,
        summary: null,
        error: message,
        usage: null,
        sessionId: null,
        denied: null,
      });
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-STDERR_TAIL);
    });

    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('line', (raw) => {
      if (raw.length > 1_000_000) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return; // Las líneas que no son JSON (avisos sueltos) se ignoran.
      }
      if (options.inspect) {
        for (const watched of parser.watch?.(parsed) ?? []) {
          void options.inspect(watched).then((reason) => {
            if (reason) stop(reason);
          });
        }
      }
      for (const event of parser.feed(parsed)) {
        const valid = LiveEventSchema.safeParse(event);
        if (valid.success) onEvent(valid.data);
      }
    });

    // Al salir el CLI, lo que dejó corriendo (un servidor, un watcher) se para con él.
    // Además, si algo suyo seguía con la salida abierta, así llega el «close».
    child.on('exit', () => {
      exited = true;
      alive.delete(child);
      if (!isWindows && killTree(child.pid, 'SIGTERM', true)) {
        setTimeout(() => killTree(child.pid, 'SIGKILL', true), 3000).unref();
      }
    });

    child.on('close', (code) => {
      alive.delete(child);
      const outcome = parser.finish(code);
      if (stopReason !== null) {
        finish({ ...outcome, ok: false, error: stopReason });
      } else if (!outcome.ok && stderr.trim() && /código|with code/.test(outcome.error ?? '')) {
        finish({ ...outcome, error: `${outcome.error} ${lastLine(stderr)}`.slice(0, 2000) });
      } else {
        finish(outcome);
      }
    });

    child.stdin.on('error', () => undefined);
    child.stdin.end(prompt);
  });
}

function lastLine(text: string): string {
  const lines = text.trim().split('\n');
  return (lines[lines.length - 1] ?? '').slice(0, 500);
}

/**
 * Las variables con las que Claude Code marca una sesión suya. Si la app se
 * abre desde una terminal de Claude Code, el CLI del alumno las heredaría y se
 * creería una sesión anidada (y le negaría herramientas): se quitan.
 */
const NESTED_SESSION = [
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_SSE_PORT',
];

export function cliEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(
      // El control remoto de la app de Claude pone también CLAUDE_CODE_BRIDGE_*.
      ([name]) => !NESTED_SESSION.includes(name) && !name.startsWith('CLAUDE_CODE_BRIDGE_'),
    ),
  );
}
