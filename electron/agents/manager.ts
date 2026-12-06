import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import type { LiveEvent, RealProvider, RunResult, StartAgentRequest } from '../../src/core/live';
import { claudeArgs, createClaudeParser } from './claude';
import { codexArgs, createCodexParser } from './codex';
import { collectChanges, commitAndRemove, prepareWorktree, readPatch } from './git';
import type { CliParser } from './parser';
import { runCli } from './runner';
import type { Effort } from '../../src/core/types';
import { extractPermission, resumePrompt } from '../../src/core/permissions';

/**
 * Lleva a los alumnos reales: para cada tarea prepara su worktree, lanza el
 * CLI de su IA, reenvía lo que va contando a la ventana y, al terminar, junta
 * los cambios reales. Nunca hay dos CLI con la misma tarea.
 */

export interface CliSpec {
  command: string;
  args: (effort: Effort, resume: StartAgentRequest['resume']) => string[];
  parser: (cwd: string) => CliParser;
}

export const DEFAULT_CLIS: Record<RealProvider, CliSpec> = {
  codex: { command: 'codex', args: codexArgs, parser: createCodexParser },
  claude: { command: 'claude', args: claudeArgs, parser: createClaudeParser },
};

export interface ManagerDeps {
  /** Carpeta donde viven los worktrees (fuera de tu repositorio). */
  worktreeRoot: string;
  repo: () => string | null;
  onEvent: (taskId: string, event: LiveEvent) => void;
  onDone: (taskId: string, result: RunResult) => void;
  clis?: Record<RealProvider, CliSpec>;
  timeoutMs?: number;
  /** Modelo de tu configuración del CLI; el propio CLI puede corregirlo al arrancar. */
  model?: (provider: RealProvider) => Promise<string | null>;
}

/** Una tarea real no debería pasar de media hora: si pasa, algo va mal. */
const DEFAULT_TIMEOUT = 30 * 60_000;

export function createAgentManager(deps: ManagerDeps) {
  const clis = deps.clis ?? DEFAULT_CLIS;
  const running = new Map<string, AbortController>();

  /** Siempre la misma carpeta para la misma tarea y repositorio, aunque se reinicie la app. */
  function taskDir(repo: string, taskId: string): string {
    const id = createHash('sha256').update(repo).digest('hex').slice(0, 12);
    return join(deps.worktreeRoot, id, taskId);
  }

  async function work(request: StartAgentRequest, repo: string, controller: AbortController) {
    const { taskId } = request;
    const dir = taskDir(repo, taskId);
    const fail = (error: string): RunResult => ({
      ok: false,
      summary: null,
      error,
      usage: null,
      files: [],
      sessionId: null,
      permission: null,
    });
    try {
      await prepareWorktree(repo, request.branch, dir);
    } catch (error) {
      return fail(`No pude preparar la rama ${request.branch}: ${String(error).slice(0, 300)}`);
    }

    // Los CLI cuentan las rutas ya resueltas (en macOS, /var es /private/var).
    const cwd = await realpath(dir).catch(() => dir);
    const spec = clis[request.providerId];
    const model = await deps.model?.(request.providerId).catch(() => null);
    if (model) deps.onEvent(taskId, { kind: 'modelo', model });
    const outcome = await runCli({
      command: spec.command,
      args: spec.args(request.effort, request.resume),
      cwd: dir,
      prompt: request.resume ? resumePrompt(request.resume.permission) : request.prompt,
      parser: spec.parser(cwd),
      onEvent: (event) => deps.onEvent(taskId, event),
      signal: controller.signal,
      timeoutMs: deps.timeoutMs ?? DEFAULT_TIMEOUT,
    });

    let files: RunResult['files'] = [];
    try {
      files = await collectChanges(dir);
    } catch {
      // Sin poder leer los cambios, la tarea no se puede revisar.
      if (outcome.ok) return fail('No pude leer los cambios de la tarea.');
    }
    // Si se paró a pedir permiso: la línea PERMISO de su mensaje o lo que el CLI le negó.
    const { denied, ...rest } = outcome;
    const asked = extractPermission(withoutDir(withoutDir(outcome.summary, cwd), dir));
    return {
      ...rest,
      summary: asked.summary,
      permission: asked.request ?? denied,
      files,
    };
  }

  return {
    isRunning: (taskId: string) => running.has(taskId),

    start(request: StartAgentRequest): void {
      const repo = deps.repo();
      if (running.has(request.taskId)) return;
      if (!repo) {
        deps.onDone(request.taskId, {
          ok: false,
          summary: null,
          error: 'Elige primero el repositorio del proyecto.',
          usage: null,
          files: [],
          sessionId: null,
          permission: null,
        });
        return;
      }
      const controller = new AbortController();
      running.set(request.taskId, controller);
      void work(request, repo, controller).then((result) => {
        running.delete(request.taskId);
        deps.onDone(request.taskId, result);
      });
    },

    stop(taskId: string): void {
      running.get(taskId)?.abort();
    },

    stopAll(): void {
      for (const controller of running.values()) controller.abort();
    },

    /** La carpeta de trabajo de la tarea, si todavía existe (antes de aprobarla). */
    taskFolder(taskId: string): string | null {
      const repo = deps.repo();
      if (!repo) return null;
      const dir = taskDir(repo, taskId);
      return existsSync(dir) ? dir : null;
    },

    async patch(taskId: string): Promise<string> {
      const repo = deps.repo();
      return repo ? readPatch(taskDir(repo, taskId)) : '';
    },

    async confirm(taskId: string, message: string) {
      const repo = deps.repo();
      if (!repo) throw new Error('No hay repositorio elegido.');
      if (running.has(taskId)) throw new Error('La tarea aún está en marcha.');
      return commitAndRemove(repo, taskDir(repo, taskId), message);
    },
  };
}

/**
 * Los CLI enlazan archivos con la ruta absoluta de su carpeta de trabajo, que
 * se borra al aprobar. En el informe se dejan relativos al repositorio.
 */
export function withoutDir(summary: string | null, dir: string): string | null {
  if (summary === null) return null;
  const prefix = dir.endsWith('/') ? dir : `${dir}/`;
  return summary.split(prefix).join('');
}

export type AgentManager = ReturnType<typeof createAgentManager>;
