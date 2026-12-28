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
import { UNSANDBOXED } from './claude';
import { withInstallCheck } from './install';
import { relative } from './parser';
import { askTexts, currentLanguage, liveTexts } from '../language';
import { reasonText } from '../../src/core/reasons';

/**
 * El guardia de los alumnos de Claude Code. Claude Code llama a este pequeño
 * servidor (solo en 127.0.0.1, con una clave distinta en cada tarea) antes de
 * cada herramienta, con un hook PreToolUse. El guardia decide con la lista
 * negra, no el modelo:
 * - prohibido → se le niega y se le dice por qué;
 * - instalar o descargar → espera a que tú lo apruebes o deniegues en la app;
 * - lo demás → sin opinión: mandan las reglas normales de Claude Code.
 * Las órdenes se ejecutan en el sandbox de Claude Code. Solo el guardia puede
 * sacar una de ahí, y solo si la has aprobado: si lo pide el alumno, pregunta.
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
  /** Órdenes que has aprobado y van a salir del sandbox: valen para una vez. */
  leaving: Set<string>;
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
        else reject(new Error(liveTexts().guardSilent));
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
    const decision = isPermissionRequest(input) ? confirm(run, input) : await decide(run, input);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(decision));
  }

  /**
   * Claude Code vuelve a pedir permiso para salir del sandbox aunque el hook de
   * antes ya dijera que sí. Se le confirma solo la orden que acabas de aprobar;
   * de lo demás no se opina, y sin nadie que conteste lo niega él.
   */
  function confirm(run: Run, input: unknown): object {
    const call = readCall(input);
    if (!call?.unsandboxed || !run.leaving.delete(call.target)) return {};
    return {
      hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } },
    };
  }

  async function decide(run: Run, input: unknown): Promise<object> {
    const call = readCall(input);
    if (!call) return deny('No entiendo esta herramienta: por seguridad, no.');
    run.leaving.delete(call.target);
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
    const readOnly =
      call.tool === 'Bash' &&
      verdict.kind === 'libre' &&
      readOnlyCommand(call.target, bashContext(run.cwd));
    // Quiere salir del sandbox con algo que dentro no hace falta preguntar.
    const leaves = call.unsandboxed && !readOnly && !needsNetwork(verdict);
    if (leaves && verdict.kind !== 'prohibido') {
      verdict = {
        kind: 'preguntar',
        reason: 'quiere ejecutarse fuera de su sandbox',
        part: call.target,
      };
    }
    if (verdict.kind === 'libre') {
      // Con «--permission-prompts none», lo que Claude Code no tiene permitido se
      // niega sin preguntar: las consultas que la lista negra deja pasar, las
      // aprueba el guardia (git diff, shasum, cat…).
      // Para mirar no hace falta salir del sandbox: si lo pedía, se queda dentro.
      return readOnly ? allow(READ_ONLY, call.unsandboxed ? sandboxed(call, true) : null) : {};
    }
    if (verdict.kind === 'prohibido') {
      run.denied.add(call.target);
      deps.onBlocked(
        run.taskId,
        liveTexts().blocked(verdict.part, reasonText(verdict.reason, currentLanguage())),
      );
      return deny(
        `Prohibido por la lista negra de Chalkteacher: ${verdict.reason}. No lo intentes de otra forma; si sin ello no puedes seguir, termina y explica qué falta.`,
      );
    }
    // Una sola pregunta a la vez por tarea: así tu respuesta es siempre para la que ves.
    if (waiting.has(run.taskId)) return deny(BUSY);
    const outside = askTexts().outsideSandbox;
    const request = await withInstallCheck(
      {
        tool: call.tool,
        // Si no cabe entera, que se note: una orden cortada no se aprueba nunca sola.
        command: call.target.length > 300 ? `${call.target.slice(0, 299)}…` : call.target,
        reason: call.description.slice(0, 300),
        what: `${whatFor(call, verdict.reason, run.cwd).slice(0, 300 - outside.length)}${leaves ? outside : ''}`,
        ...(leaves ? { unsandboxed: true } : {}),
      },
      run.cwd,
      call.target,
    );
    if (waiting.has(run.taskId)) return deny(BUSY);
    const { allow: allowed, instruction, byPerson } = await ask(run.taskId, request);
    if (allowed) {
      // Instalar o descargar necesita internet: lo aprobado sale del sandbox. Lo
      // demás (abrir un servidor, borrar…) se queda dentro.
      const outside = leaves || needsNetwork(verdict);
      if (outside && call.tool === 'Bash') run.leaving.add(call.target);
      return allow(
        'Aprobado por la persona en Chalkteacher.',
        call.tool === 'Bash' ? sandboxed(call, !outside) : null,
      );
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
      const run: Run = {
        taskId,
        cwd,
        teacher,
        calls: 0,
        denied: new Set(),
        refused: new Set(),
        leaving: new Set(),
      };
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

/**
 * El sandbox de las órdenes del alumno, y de todo lo que ellas lancen (sus
 * pruebas, por ejemplo). Va en `--settings`, que manda sobre los ajustes del
 * repositorio. Claude Code esconde además las credenciales habituales.
 */
const sandboxFor = (guard: string) => ({
  enabled: true,
  // Sin sandbox no se trabaja: mejor un error claro que órdenes sueltas.
  failIfUnavailable: true,
  // Estar en el sandbox no aprueba nada: siguen mandando los permisos de siempre.
  autoAllowBashIfSandboxed: false,
  // Para que lo que apruebas pueda salir. El guardia para lo que lo pida sin permiso.
  allowUnsandboxedCommands: true,
  network: {
    // Fuera de lo que tú tengas permitido en tus ajustes, nada de internet.
    strictAllowlist: true,
    // Con el sandbox, Claude Code también pasa por este filtro sus llamadas al guardia.
    allowedDomains: [guard],
    // Muchas pruebas abren un servidor en localhost.
    allowLocalBinding: true,
  },
});

/** Los ajustes de Claude Code con el sandbox y el hook del guardia (van en `--settings`). */
export function hookSettings(url: string): string {
  return JSON.stringify({
    sandbox: sandboxFor(new URL(url).host),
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
      // Confirma lo que ya has aprobado para fuera del sandbox (confirm).
      PermissionRequest: [{ matcher: 'Bash', hooks: [{ type: 'http', url, timeout: 30 }] }],
    },
  });
}

/** Lo que quiere hacer, dicho en claro, para la petición de permiso. */
function whatFor(call: Call, reason: string, cwd: string): string {
  const short = relative(call.target, cwd);
  const shown = reasonText(reason, currentLanguage());
  if (call.tool === 'Bash')
    return describeCommand(call.target, bashContext(cwd), currentLanguage());
  if (call.tool === 'WebFetch') return askTexts().readPage(short.slice(0, 120));
  if (EDITS.has(call.tool)) return askTexts().change(short, shown);
  if (reason.includes('fuera de su carpeta')) return askTexts().readFileOutside(short);
  return shown;
}

const BUSY =
  'Ya hay otra petición tuya esperando respuesta. Espera a que se resuelva y vuelve a intentarlo.';
const EDITS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);

function isPermissionRequest(input: unknown): boolean {
  return (input as { hook_event_name?: unknown } | null)?.hook_event_name === 'PermissionRequest';
}

interface Call {
  tool: string;
  /** La orden exacta o la ruta. */
  target: string;
  description: string;
  /** Pide ejecutarse fuera del sandbox. */
  unsandboxed: boolean;
  /** Lo que recibe la herramienta, tal cual. */
  input: Record<string, unknown>;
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
  return {
    tool,
    target,
    description: str(a['description']).slice(0, 300),
    unsandboxed: tool === 'Bash' && Boolean(a[UNSANDBOXED]),
    input: a,
  };
}

/** Lo que dice la lista negra de una llamada a una herramienta. */
export function judgeCall(call: Call, cwd: string, teacher = false): Verdict {
  const context = contextFor(cwd, teacher);
  switch (call.tool) {
    case 'Bash':
      return judgeCommand(call.target, bashContext(cwd, teacher));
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

const READ_ONLY = 'Solo consulta, y la lista negra la deja pasar.';

/**
 * Si lo que hay que preguntar es instalar o descargar, que en el sandbox no
 * funciona. Un script del proyecto que instale no cuenta: hace más cosas.
 */
function needsNetwork(verdict: Verdict): boolean {
  return verdict.kind === 'preguntar' && /^(descarga|instala|consulta GitHub)/.test(verdict.reason);
}

/** La misma orden, dentro o fuera del sandbox. */
function sandboxed(call: Call, inside: boolean): Record<string, unknown> {
  return { ...call.input, [UNSANDBOXED]: !inside };
}

function allow(reason: string, updatedInput: Record<string, unknown> | null) {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'allow',
      permissionDecisionReason: reason,
      ...(updatedInput ? { updatedInput } : {}),
    },
  };
}

function deny(reason: string) {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  };
}

/** La herramienta Bash de Claude Code es siempre un bash: en Windows, el de Git. */
function bashContext(cwd: string, teacher = false): JudgeContext {
  return { ...contextFor(cwd, teacher), shell: 'posix' };
}
