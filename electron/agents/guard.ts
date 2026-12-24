import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  judgeCommand,
  judgePath,
  judgeRead,
  describeCommand,
  readOnlyCommand,
  type JudgeContext,
  type Verdict,
} from '../../src/core/blacklist';
import type { PermissionRequest } from '../../src/core/permissions';
import { withInstallCheck } from './install';

/**
 * El guardia de los alumnos de Claude Code. Claude Code llama a este pequeño
 * servidor (solo en 127.0.0.1, con una clave distinta en cada tarea) antes de
 * cada herramienta, con un hook PreToolUse. El guardia decide con la lista
 * negra, no el modelo:
 * - prohibido → se le niega y se le dice por qué;
 * - instalar o descargar → espera a que tú lo apruebes o deniegues en la app;
 * - lo demás → sin opinión: mandan las reglas normales de Claude Code.
 * Si el guardia no contesta, Claude Code bloquea la herramienta (onFailure).
 */

export interface GuardDeps {
  /** Alguien empieza o deja de esperar tu respuesta: el icono del Dock lo refleja. */
  onWaitingChange?: () => void;
  /** Un alumno pide algo en vivo: sale en su sesión, su ficha y el panel. */
  onAsk: (taskId: string, request: PermissionRequest) => void;
  /** Algo que la lista negra le ha negado, para contarlo en su sesión. */
  onBlocked: (taskId: string, text: string) => void;
  /** Cuánto espera tu respuesta antes de negarlo. */
  askTimeoutMs?: number;
  /** Si otra tarea tiene cambios sin aprobar en ese archivo (trabajando o entregada), cuál. */
  busy?: (taskId: string, path: string) => string | null;
}

interface Run {
  taskId: string;
  cwd: string;
  /** La tarea la hace el profesor: puede escribir en las skills del proyecto. */
  teacher: boolean;
  calls: number;
  /** Lo que ya se le ha negado (órdenes y rutas), para el vigilante. */
  denied: Set<string>;
  /** Lo que has denegado tú: al acabar su turno no se te vuelve a preguntar. */
  refused: Set<string>;
}

/** Tu respuesta a un permiso en vivo: se espera hasta 15 minutos. */
const ASK_TIMEOUT = 15 * 60_000;
const MAX_BODY = 1_000_000;

export function createGuard(deps: GuardDeps) {
  const runs = new Map<string, Run>();
  /** Tu respuesta: sí, no, o no con otra instrucción. */
  const waiting = new Map<
    string,
    (allow: boolean, instruction?: string, byPerson?: boolean) => void
  >();
  let server: Server | null = null;
  let port: Promise<number> | null = null;

  function listen(): Promise<number> {
    port ??= new Promise((resolvePort, reject) => {
      server = createServer((req, res) => void handle(req, res));
      server.on('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const address = server?.address();
        if (address && typeof address === 'object') resolvePort(address.port);
        else reject(new Error('El guardia no pudo escuchar.'));
      });
    });
    return port;
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const token = /^\/hook\/([a-f0-9]{64})$/.exec(req.url ?? '')?.[1];
    const run = token ? runs.get(token) : undefined;
    if (req.method !== 'POST' || !run) {
      res.writeHead(404).end();
      return;
    }
    let body = '';
    for await (const chunk of req) {
      body += String(chunk);
      if (body.length > MAX_BODY) {
        res.writeHead(413).end();
        return;
      }
    }
    run.calls += 1;
    let input: unknown;
    try {
      input = JSON.parse(body);
    } catch {
      input = null;
    }
    const decision = await decide(run, input);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(decision));
  }

  async function decide(run: Run, input: unknown): Promise<object> {
    const call = readCall(input);
    if (!call) return deny('No entiendo esta herramienta: por seguridad, no.');
    let verdict = judgeCall(call, run.cwd, run.teacher);
    // Pisar a otro alumno: el archivo tiene cambios de otra tarea aún sin aprobar.
    const other =
      verdict.kind === 'libre' && EDITS.has(call.tool)
        ? deps.busy?.(run.taskId, call.target)
        : null;
    if (other) {
      verdict = {
        kind: 'preguntar',
        reason: `${other} también tiene cambios sin aprobar en este archivo`,
        part: call.target,
      };
    }
    if (verdict.kind === 'libre') {
      // Con «--permission-prompts none», lo que Claude Code no tiene permitido se
      // niega sin preguntar: las consultas que la lista negra deja pasar, las
      // aprueba el guardia (git diff, shasum, cat…).
      return call.tool === 'Bash' && readOnlyCommand(call.target, contextFor(run.cwd)) ? ALLOW : {};
    }
    if (verdict.kind === 'prohibido') {
      run.denied.add(call.target);
      deps.onBlocked(run.taskId, `La lista negra le niega «${verdict.part}»: ${verdict.reason}.`);
      return deny(
        `Prohibido por la lista negra de Chalkteacher: ${verdict.reason}. No lo intentes de otra forma; si sin ello no puedes seguir, termina y explica qué falta.`,
      );
    }
    // Una sola pregunta a la vez por tarea: así tu respuesta es siempre para la que ves.
    if (waiting.has(run.taskId)) return deny(BUSY);
    const request = await withInstallCheck(
      {
        tool: call.tool,
        // Si no cabe entera, que se note: una orden cortada no se aprueba nunca sola.
        command: call.target.length > 300 ? `${call.target.slice(0, 299)}…` : call.target,
        reason: call.description.slice(0, 300),
        what: whatFor(call, verdict.reason, run.cwd).slice(0, 300),
      },
      run.cwd,
      call.target,
    );
    if (waiting.has(run.taskId)) return deny(BUSY);
    const { allow, instruction, byPerson } = await ask(run.taskId, request);
    if (allow) {
      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'allow',
          permissionDecisionReason: 'Aprobado por la persona en Chalkteacher.',
        },
      };
    }
    run.denied.add(call.target);
    if (byPerson) run.refused.add(call.target);
    if (instruction) {
      return deny(`No se te da permiso para esto. En su lugar, la persona te dice: ${instruction}`);
    }
    return deny(
      'La persona lo ha denegado. Sigue sin ello si puedes; si no, termina y explica qué falta.',
    );
  }

  function ask(
    taskId: string,
    request: PermissionRequest,
  ): Promise<{ allow: boolean; instruction: string | null; byPerson: boolean }> {
    return new Promise((resolveAnswer) => {
      const timer = setTimeout(() => answer(false), deps.askTimeoutMs ?? ASK_TIMEOUT);
      const answer = (allow: boolean, instruction?: string, byPerson = false) => {
        clearTimeout(timer);
        if (waiting.get(taskId) === answer) {
          waiting.delete(taskId);
          deps.onWaitingChange?.();
        }
        const other = instruction?.trim().slice(0, 500) || null;
        resolveAnswer({ allow: allow && other === null, instruction: other, byPerson });
      };
      waiting.set(taskId, answer);
      deps.onWaitingChange?.();
      deps.onAsk(taskId, request);
    });
  }

  return {
    /**
     * Prepara la vigilancia de una tarea. Devuelve los ajustes con el hook
     * para pasárselos a Claude Code (`--settings`) y cómo saber qué ha negado.
     */
    async register(taskId: string, cwd: string, teacher = false) {
      const token = randomBytes(32).toString('hex');
      const run: Run = { taskId, cwd, teacher, calls: 0, denied: new Set(), refused: new Set() };
      runs.set(token, run);
      const url = `http://127.0.0.1:${await listen()}/hook/${token}`;
      return {
        settings: hookSettings(url),
        /** Si el guardia ya le negó esa orden o ruta. */
        denied: (target: string) => run.denied.has(target),
        /** Si se lo has denegado tú (no por tardar en contestar). */
        refused: (target: string) => run.refused.has(target),
        calls: () => run.calls,
        release: () => {
          runs.delete(token);
          waiting.get(taskId)?.(false);
        },
      };
    },

    /** Si esa tarea está parada esperando tu respuesta a un permiso en vivo. */
    asking: (taskId: string): boolean => waiting.has(taskId),

    /** Tu respuesta desde la app. Devuelve si había algo esperando. */
    answer(taskId: string, allow: boolean, instruction?: string): boolean {
      const pending = waiting.get(taskId);
      pending?.(allow, instruction, true);
      return pending !== undefined;
    },

    close() {
      for (const pending of waiting.values()) pending(false);
      server?.close();
    },
  };
}

export type Guard = ReturnType<typeof createGuard>;

/** Los ajustes de Claude Code con el hook del guardia (van en `--settings`). */
export function hookSettings(url: string): string {
  return JSON.stringify({
    hooks: {
      PreToolUse: [
        {
          matcher: 'Bash|Edit|MultiEdit|Write|NotebookEdit|Read|Grep|Glob|WebFetch',
          hooks: [
            {
              type: 'http',
              url,
              // Esperar tu respuesta puede llevar un rato; más que eso, se niega.
              timeout: 20 * 60,
              // Si el guardia no contesta, la herramienta no se usa.
              onFailure: 'block',
            },
          ],
        },
      ],
    },
  });
}

/** Lo que quiere hacer, dicho en claro, para la petición de permiso. */
function whatFor(call: Call, reason: string, cwd: string): string {
  const short = call.target.startsWith(`${cwd}/`) ? call.target.slice(cwd.length + 1) : call.target;
  if (call.tool === 'Bash') return describeCommand(call.target, contextFor(cwd));
  if (call.tool === 'WebFetch') return `Leer una página de internet (${short.slice(0, 120)})`;
  if (EDITS.has(call.tool)) return `Cambiar ${short}, aunque ${reason}`;
  if (reason.includes('fuera de su carpeta'))
    return `Leer un archivo fuera de su carpeta: ${short}`;
  return reason;
}

const BUSY =
  'Ya hay otra petición tuya esperando respuesta. Espera a que se resuelva y vuelve a intentarlo.';
const EDITS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);

interface Call {
  tool: string;
  /** La orden exacta o la ruta. */
  target: string;
  description: string;
}

function readCall(input: unknown): Call | null {
  if (typeof input !== 'object' || input === null) return null;
  const { tool_name: tool, tool_input: args } = input as Record<string, unknown>;
  if (typeof tool !== 'string' || typeof args !== 'object' || args === null) return null;
  const a = args as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const target =
    tool === 'Bash'
      ? str(a['command'])
      : tool === 'WebFetch'
        ? str(a['url'])
        : tool === 'Glob' && /^[/~]|(^|\/)\.\.(\/|$)/.test(str(a['pattern']))
          ? str(a['pattern']) // El patrón ya dice en qué carpeta busca.
          : str(a['file_path'] ?? a['notebook_path'] ?? a['path']);
  return { tool, target, description: str(a['description']).slice(0, 300) };
}

/** Lo que dice la lista negra de una llamada a una herramienta. */
export function judgeCall(call: Call, cwd: string, teacher = false): Verdict {
  const context = contextFor(cwd, teacher);
  switch (call.tool) {
    case 'Bash':
      return judgeCommand(call.target, context);
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return judgePath(call.target, context);
    case 'Read':
    case 'Grep':
    case 'Glob':
      // Grep y Glob sin ruta buscan en su carpeta.
      return call.target ? judgeRead(call.target, context) : { kind: 'libre' };
    case 'WebFetch':
      return { kind: 'preguntar', reason: 'quiere leer una página de internet', part: call.target };
    default:
      return { kind: 'libre' };
  }
}

/** Lo que necesita la lista negra de la carpeta de la tarea: scripts y programas instalados. */
export function contextFor(cwd: string, teacher = false): JudgeContext {
  return {
    cwd,
    skillWriter: teacher,
    home: homedir(),
    scripts: readScripts(cwd),
    localBin: (name) =>
      /^[\w@./-]+$/.test(name) && existsSync(join(cwd, 'node_modules', '.bin', name)),
  };
}

function readScripts(cwd: string): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
    const scripts = (parsed as { scripts?: unknown }).scripts;
    if (typeof scripts !== 'object' || scripts === null) return {};
    return Object.fromEntries(
      Object.entries(scripts).filter((e): e is [string, string] => typeof e[1] === 'string'),
    );
  } catch {
    return {};
  }
}

const ALLOW = {
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'allow',
    permissionDecisionReason: 'Solo consulta, y la lista negra la deja pasar.',
  },
};

function deny(reason: string) {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  };
}
