import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BUDGET_TOOL,
  budgetTokens,
  sandboxAllows,
  formatTokens,
  type LiveEvent,
  type RealProvider,
  type RunResult,
  type SandboxState,
  type StartAgentRequest,
} from '../../src/core/live';
import { claudeArgs, createClaudeParser } from './claude';
import { codexArgs, createCodexParser } from './codex';
import {
  collectChanges,
  commitAndRemove,
  discardWorktree,
  prepareWorktree,
  readPatch,
  restoreSnapshot,
  snapshot,
} from './git';
import { relative, type CliParser, type Watched } from './parser';
import { QUIT_REASON, runCli } from './runner';
import type { Effort } from '../../src/core/types';
import {
  changesPrompt,
  extractPermission,
  insteadPrompt,
  restartPrompt,
  extractGate,
  resumePrompt,
} from '../../src/core/permissions';
import { judgeCommand, judgePath } from '../../src/core/blacklist';
import { contextFor, type Guard } from './guard';
import { withInstallCheck } from './install';
import { runApproved } from './approved';
import { notesIn, testCommandIn, writeNotes } from './notes';
import { withTestsFirst } from '../../src/core/odd';
import { askTexts, currentLanguage, liveTexts, texts } from '../language';
import { reasonText } from '../../src/core/reasons';

/**
 * Lleva a los alumnos reales: para cada tarea prepara su worktree, lanza el
 * CLI de su IA, reenvía lo que va contando a la ventana y, al terminar, junta
 * los cambios reales. Nunca hay dos CLI con la misma tarea.
 */

export interface CliSpec {
  command: string;
  /** settings: los ajustes con el hook del guardia (solo los usa Claude Code). */
  args: (
    effort: Effort,
    resume: StartAgentRequest['resume'],
    settings: string | null,
    /** El modelo de su nivel; null: el de tu configuración del CLI. */
    model: string | null,
  ) => string[];
  parser: (cwd: string, refused?: (target: string) => boolean) => CliParser;
}

export const DEFAULT_CLIS: Record<RealProvider, CliSpec> = {
  codex: {
    command: 'codex',
    // Los ajustes del guardia solo los usa Claude Code: Codex no tiene hooks.
    args: (effort, resume, _settings, model) => codexArgs(effort, resume, model),
    parser: createCodexParser,
  },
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
  /** Si los alumnos pueden trabajar en este sistema; si no, no se empieza. */
  sandbox?: () => Promise<SandboxState>;
  /** En Windows: espera a que el sandbox de Codex llegue a la carpeta de la tarea. */
  reachable?: (cwd: string, signal: AbortSignal) => Promise<boolean>;
  /** El guardia de Claude Code (hook con la lista negra y los permisos en vivo). */
  guard?: Guard;
  /** Cuánto espera el vigilante a que el guardia haya negado algo antes de parar a Claude. */
  guardGraceMs?: number;
  /**
   * Los archivos de las tareas con cambios sin aprobar y sin CLI trabajando
   * (entregadas para revisar o paradas esperando tu permiso). Siguen siendo
   * suyos hasta que apruebes o descartes, aunque se reinicie la app.
   */
  pending?: () => { taskId: string; files: readonly string[] }[];
}

/** Una tarea real no debería pasar de media hora: si pasa, algo va mal. */
const DEFAULT_TIMEOUT = 30 * 60_000;

export function createAgentManager(deps: ManagerDeps) {
  const clis = deps.clis ?? DEFAULT_CLIS;
  const running = new Map<string, AbortController>();
  /** El pid del CLI de cada tarea, mientras trabaja. */
  const pids = new Map<string, number>();
  /** Carpeta y archivos que ha cambiado cada tarea en marcha, para no pisarse. */
  const touching = new Map<string, { cwd: string; files: Set<string> }>();

  /**
   * Otra tarea con cambios sin aprobar en ese archivo (ruta absoluta o
   * relativa): trabajando ahora o ya entregada. La marca dura hasta que la
   * apruebas o la descartas, no solo mientras su CLI trabaja.
   */
  function busy(taskId: string, path: string): string | null {
    const own = touching.get(taskId);
    if (!own) return null;
    const rel = relative(path, own.cwd);
    for (const [other, info] of touching) {
      if (other !== taskId && info.files.has(rel)) return other;
    }
    for (const other of deps.pending?.() ?? []) {
      if (other.taskId !== taskId && !touching.has(other.taskId) && other.files.includes(rel))
        return other.taskId;
    }
    return null;
  }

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
    const sandbox = (await deps.sandbox?.()) ?? 'ok';
    if (sandbox !== 'ok' && !sandboxAllows(sandbox, request.providerId)) {
      return fail(texts().cli.sandbox[sandbox]);
    }
    try {
      const notes = await prepareWorktree(repo, request.branch, dir, request.baseBranches);
      for (const { base, joined } of notes) {
        deps.onEvent(
          taskId,
          joined
            ? {
                kind: 'herramienta',
                tool: 'Otra',
                target: base,
                detail: liveTexts().joined,
              }
            : {
                kind: 'aviso',
                text: liveTexts().notJoined(base),
              },
        );
      }
    } catch (error) {
      return fail(texts().cli.prepareBranch(request.branch, String(error).slice(0, 300)));
    }

    // Los CLI cuentan las rutas ya resueltas (en macOS, /var es /private/var; en Windows,
    // los nombres cortos se alargan): se les da la carpeta ya resuelta.
    const cwd = await realpath(dir).catch(() => dir);
    if (
      sandbox === 'windows' &&
      deps.reachable &&
      !(await deps.reachable(cwd, controller.signal))
    ) {
      return fail(controller.signal.aborted ? texts().cli.stopped : texts().cli.unreachable);
    }
    const spec = clis[request.providerId];
    // Su nivel decide modelo y esfuerzo (tu tabla de Ajustes); sin modelo, el de tu CLI.
    deps.onEvent(taskId, {
      kind: 'nivel',
      plan: { model: request.model, effort: request.effort },
    });
    const model =
      request.model ?? (await deps.model?.(request.providerId).catch(() => null)) ?? null;
    if (model) deps.onEvent(taskId, { kind: 'modelo', model });

    // ODD: la ficha de una tarea larga, para poder retomarla. Sin ella también trabaja.
    if (request.notes) {
      await writeNotes(repo, dir, taskId, request.notes).catch((error: unknown) => {
        deps.onEvent(taskId, {
          kind: 'aviso',
          text: liveTexts().noNotes(String(error).slice(0, 200)),
        });
      });
    }

    // Lo que aprobaste al final del turno anterior lo ejecuta la app, no el alumno.
    let prompt = request.prompt;
    if (!request.resume) {
      // Si se ve cómo se ejecutan las pruebas, el alumno empieza por la prueba.
      prompt = withTestsFirst(prompt, await testCommandIn(dir));
    }
    if (request.resume?.restart) {
      // La app se cerró a mitad: sigue su misma sesión en su misma carpeta.
      prompt = restartPrompt(notesIn(dir, taskId));
    } else if (request.resume?.feedback) {
      // Le devolviste la entrega: sigue su sesión con lo que pides cambiar.
      prompt = changesPrompt(request.resume.feedback);
    } else if (request.resume?.permission) {
      const { permission } = request.resume;
      let ran: { ok: boolean; output: string } | null = null;
      if (request.resume.instruction) {
        // Le diste otra instrucción: no se ejecuta lo que pidió.
        prompt = insteadPrompt(permission, request.resume.instruction);
      } else if (permission.tool === 'Bash') {
        deps.onEvent(taskId, {
          kind: 'aviso',
          text: liveTexts().running(permission.command),
        });
        ran = await runApproved(permission.command, cwd);
        deps.onEvent(taskId, {
          kind: 'herramienta',
          tool: 'Terminal',
          target: permission.command.slice(0, 500),
          detail: ran.ok ? 'bien (lo ejecutó la app)' : 'falló (lo ejecutó la app)',
        });
      }
      if (!request.resume.instruction) prompt = resumePrompt(permission, ran);
    }

    // Claude Code pregunta al guardia antes de cada herramienta.
    const watch =
      request.providerId === 'claude' && deps.guard
        ? await deps.guard.register(taskId, cwd, request.teacher)
        : null;
    const grace = deps.guardGraceMs ?? 2500;
    const mine = { cwd, files: new Set<string>() };
    touching.set(taskId, mine);
    /** El vigilante: si algo de la lista negra llega a ejecutarse, se para en el acto. */
    const inspect = async (watched: Watched): Promise<string | null> => {
      const context = contextFor(cwd, request.teacher);
      const target = watched.kind === 'orden' ? watched.command : watched.path;
      const verdict =
        watched.kind === 'orden'
          ? judgeCommand(target, { ...context, ...(watched.shell ? { shell: watched.shell } : {}) })
          : judgePath(target, context);
      if (watched.kind === 'archivo' && verdict.kind !== 'prohibido') {
        // Con Codex no se le puede preguntar a mitad: se avisa de que pisa a otro.
        const other = busy(taskId, target);
        if (other && !watch) {
          deps.onEvent(taskId, {
            kind: 'aviso',
            text: liveTexts().overlap(relative(target, cwd), other),
          });
        }
        mine.files.add(relative(target, cwd));
      }
      if (verdict.kind !== 'prohibido') return null;
      if (watch) {
        // Con Claude, el guardia lo niega antes de ejecutarse: se comprueba que lo hizo.
        for (let waited = 0; waited <= grace; waited += 250) {
          if (watch.denied(target)) return null;
          await new Promise((r) => setTimeout(r, 250));
        }
      }
      return liveTexts().stopped(verdict.part, reasonText(verdict.reason, currentLanguage()));
    };

    // El presupuesto: al pasarse de los tokens de su turno, se para a pedir permiso.
    let overBudget: number | null = null;
    const onEvent = (event: LiveEvent) => {
      deps.onEvent(taskId, event);
      const limit = request.tokenLimit;
      if (
        event.kind === 'uso' &&
        limit &&
        overBudget === null &&
        budgetTokens(event.usage) > limit
      ) {
        overBudget = budgetTokens(event.usage);
        controller.abort();
      }
    };

    let outcome;
    try {
      outcome = await runCli({
        command: spec.command,
        args: spec.args(request.effort, request.resume, watch?.settings ?? null, request.model),
        cwd,
        prompt,
        parser: spec.parser(cwd, watch?.refused),
        onEvent,
        signal: controller.signal,
        timeoutMs: deps.timeoutMs ?? DEFAULT_TIMEOUT,
        inspect,
        onSpawn: (pid) => pids.set(taskId, pid),
      });
    } finally {
      watch?.release();
      touching.delete(taskId);
      pids.delete(taskId);
    }

    let files: RunResult['files'] = [];
    try {
      files = await collectChanges(dir);
    } catch {
      // Sin poder leer los cambios, la tarea no se puede revisar.
      if (outcome.ok) return fail(texts().cli.readChanges);
    }
    // La foto de cómo deja la carpeta, para poder volver a ella al revisar.
    const shot = files.length > 0 ? await snapshot(dir, request.branch).catch(() => null) : null;
    if (overBudget !== null && outcome.sessionId && request.tokenLimit) {
      const limit = request.tokenLimit;
      return {
        ok: true,
        summary: withoutDir(withoutDir(outcome.summary, cwd), dir),
        error: null,
        usage: outcome.usage,
        sessionId: outcome.sessionId,
        files,
        snapshot: shot,
        permission: {
          tool: BUDGET_TOOL,
          command: askTexts().budget(formatTokens(limit)),
          reason: askTexts().budgetReason(formatTokens(overBudget), formatTokens(limit)),
          what: askTexts().budgetWhat,
        },
      };
    }
    // Si se paró a pedir permiso: la línea PERMISO de su mensaje o lo que el CLI le negó.
    const { denied, ...rest } = outcome;
    const asked = extractPermission(
      withoutDir(withoutDir(outcome.summary, cwd), dir),
      currentLanguage(),
      contextFor(cwd),
    );
    // O se paró en la puerta del plan, a que decidas antes de tocar nada.
    const gate = request.gate
      ? extractGate(asked.summary, currentLanguage())
      : { summary: asked.summary, request: null };
    const wanted = asked.request ?? denied ?? gate.request;
    return {
      ...rest,
      summary: gate.summary,
      permission: wanted ? await withInstallCheck(wanted, cwd) : null,
      files,
      snapshot: shot,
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
          error: texts().errors.noRepo,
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

    busy,

    /** Tu respuesta a un permiso en vivo. */
    answer(taskId: string, allow: boolean, instruction?: string): boolean {
      return deps.guard?.answer(taskId, allow, instruction) ?? false;
    },

    /** Las tareas con su CLI trabajando ahora mismo. */
    runningTasks: (): string[] => [...running.keys()],

    /** El pid del CLI de cada tarea en marcha, para saber de quién es cada puerto. */
    processes: (): Map<number, string> => new Map([...pids].map(([task, pid]) => [pid, task])),

    /**
     * Para todos. Con quitting (la app se cierra), en el acto y sin esperar a
     * que paren con cortesía: no habrá un después para obligarles.
     */
    stopAll(quitting = false): void {
      for (const controller of running.values()) {
        controller.abort(quitting ? QUIT_REASON : undefined);
      }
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

    /** Borra la carpeta y la rama de una tarea que descartas. */
    async discard(taskId: string, branch: string, checkOnly = false): Promise<void> {
      const repo = deps.repo();
      if (!repo) throw new Error(texts().errors.noRepoChosen);
      if (running.has(taskId)) throw new Error(texts().errors.taskRunning);
      await discardWorktree(repo, taskDir(repo, taskId), branch, checkOnly);
    },

    /**
     * Devuelve la carpeta de una tarea en revisión a un punto de control suyo.
     * Dice sus cambios de ahora y la foto que hizo antes, si hizo una.
     */
    async restore(taskId: string, branch: string, sha: string) {
      const repo = deps.repo();
      if (!repo) throw new Error(texts().errors.noRepoChosen);
      if (running.has(taskId)) throw new Error(texts().errors.taskRunning);
      const dir = taskDir(repo, taskId);
      const { saved } = await restoreSnapshot(dir, branch, sha);
      return { changes: await collectChanges(dir), saved };
    },

    async confirm(
      taskId: string,
      message: string,
      expected?: { branch: string; tree: string | undefined },
    ) {
      const repo = deps.repo();
      if (!repo) throw new Error(texts().errors.noRepoChosen);
      if (running.has(taskId)) throw new Error(texts().errors.taskRunning);
      return commitAndRemove(repo, taskDir(repo, taskId), message, expected);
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
