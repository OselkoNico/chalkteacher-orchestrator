import type { LiveEvent } from '../../src/core/live';
import type { Effort, Usage } from '../../src/core/types';
import { claudeRateLimit } from '../../src/core/limits';
import { GATE_TOOL, type PermissionRequest } from '../../src/core/permissions';
import { describeCommand } from '../../src/core/blacklist';
import { BUDGET_TOOL } from '../../src/core/live';
import {
  count,
  field,
  relative,
  sessionId,
  text,
  tool,
  type CliParser,
  type Watched,
} from './parser';
import { texts } from '../language';

/**
 * Claude Code en modo no interactivo: `claude -p --output-format stream-json`.
 * Edita archivos sin preguntar (acceptEdits) y nadie contesta permisos
 * (`--permission-prompts none`): lo que necesitaría permiso se deniega y el
 * alumno sigue sin ello. Solo puede ejecutar las pruebas y mirar git. Antes de
 * cada herramienta pregunta al guardia de la app (guard.ts): la lista negra se
 * niega siempre y lo de instalar te lo pregunta en vivo. Sus órdenes van en el
 * sandbox de Claude Code: solo escriben en su carpeta y no salen a internet. Usa la sesión que ya
 * tengas iniciada en Claude Code; la app no lee credenciales.
 */

const EFFORT: Record<Effort, string> = { baja: 'low', media: 'medium', alta: 'high' };

/** Lo único de la terminal que puede hacer sin preguntar: pruebas y consultas de git. */
const ALLOWED = [
  'Bash(npm test *)',
  'Bash(npm run *)',
  'Bash(npx vitest *)',
  'Bash(git status *)',
  'Bash(git diff *)',
  'Bash(git log *)',
];
/** Con lo que Claude Code pide ejecutar una orden fuera de su sandbox. */
export const UNSANDBOXED = 'dangerouslyDisableSandbox';
const DISALLOWED = ['Bash(git commit *)', 'Bash(git push *)', 'Bash(git checkout *)'];

/** Cómo se le concede a Claude Code lo que pidió: la orden exacta, nunca un comodín. */
export function claudeAllowRule(permission: PermissionRequest): string | null {
  if (
    !/^[A-Z]\w*$/.test(permission.tool) ||
    permission.tool === BUDGET_TOOL ||
    permission.tool === GATE_TOOL
  )
    return null;
  if (permission.command.includes(',') || /[()]/.test(permission.command)) return null;
  return permission.tool === 'Bash' ? `Bash(${permission.command})` : permission.tool;
}

export function claudeArgs(
  effort: Effort,
  resume: {
    sessionId: string;
    permission: PermissionRequest | null;
    instruction?: string | null;
  } | null = null,
  settings: string | null = null,
  model: string | null = null,
): string[] {
  const allowed = [...ALLOWED];
  // Una orden aprobada ya la ha ejecutado la app: solo se le conceden otras herramientas.
  // Si le diste otra instrucción en vez de aprobar, no se le concede nada.
  const rule =
    resume?.permission && !resume.instruction && resume.permission.tool !== 'Bash'
      ? claudeAllowRule(resume.permission)
      : null;
  if (rule) allowed.push(rule);
  return [
    ...(resume ? ['--resume', resume.sessionId] : []),
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--permission-mode',
    'acceptEdits',
    '--permission-prompts',
    'none',
    '--effort',
    EFFORT[effort],
    ...(model ? ['--model', model] : []),
    '--allowedTools',
    allowed.join(','),
    '--disallowedTools',
    DISALLOWED.join(','),
    // El hook del guardia: la lista negra y los permisos en vivo.
    ...(settings ? ['--settings', settings] : []),
  ];
}

const TOOLS: Record<string, { kind: 'Leer' | 'Editar' | 'Terminal' | 'Buscar'; key: string }> = {
  Read: { kind: 'Leer', key: 'file_path' },
  Edit: { kind: 'Editar', key: 'file_path' },
  MultiEdit: { kind: 'Editar', key: 'file_path' },
  Write: { kind: 'Editar', key: 'file_path' },
  NotebookEdit: { kind: 'Editar', key: 'notebook_path' },
  Bash: { kind: 'Terminal', key: 'command' },
  Grep: { kind: 'Buscar', key: 'pattern' },
  Glob: { kind: 'Buscar', key: 'pattern' },
  WebSearch: { kind: 'Buscar', key: 'query' },
  WebFetch: { kind: 'Buscar', key: 'url' },
};

/** Lo que dice Claude Code cuando una orden no se ejecuta porque se le negó. */
const NOT_RUN =
  /requested permissions|haven't granted|permission (?:to use|denied|was denied)|blocked by|hook|denied|prohibido|lista negra|no tienes permiso/i;

/**
 * Si una orden con error no llegó a ejecutarse. Claude Code marca los fallos
 * reales con «Exit code N»: esos se ejecutaron, diga lo que diga su salida
 * (que puede hablar de «hooks» de React, por ejemplo).
 */
function notRun(result: string): boolean {
  return !/^\s*Exit code \d+/.test(result) && NOT_RUN.test(result);
}

/** El archivo, la dirección o el patrón de una herramienta que se negó. */
function deniedPath(input: unknown): unknown {
  return (
    field(input, 'file_path') ??
    field(input, 'notebook_path') ??
    field(input, 'url') ??
    field(input, 'path') ??
    field(input, 'pattern')
  );
}

/** El texto de un tool_result: una cadena o una lista de bloques de texto. */
function resultText(content: unknown): string {
  if (typeof content === 'string') return content.slice(0, 2000);
  if (!Array.isArray(content)) return '';
  return content
    .map((block) => text(field(block, 'text'), 2000))
    .join('\n')
    .slice(0, 2000);
}

/** `refused`: lo que ya has denegado en vivo, para no volver a pedírtelo al acabar. */
export function createClaudeParser(
  cwd: string,
  refused: (target: string) => boolean = () => false,
): CliParser {
  let result: { isError: boolean; text: string | null; usage: Usage } | null = null;
  let lastMessage: string | null = null;
  let session: string | null = null;
  let denied: PermissionRequest | null = null;
  /** Tokens de cada mensaje (el mismo mensaje puede llegar en varias líneas). */
  const perMessage = new Map<string, Usage>();
  /** Órdenes de terminal en curso, por id de herramienta, para saber cómo salieron. */
  const commands = new Map<string, string>();

  return {
    watch(line) {
      if (field(line, 'type') !== 'assistant') return [];
      const content = field(field(line, 'message'), 'content');
      if (!Array.isArray(content)) return [];
      const watched: Watched[] = [];
      for (const block of content) {
        if (field(block, 'type') !== 'tool_use') continue;
        const name = text(field(block, 'name'), 80);
        const input = field(block, 'input');
        if (name === 'Bash')
          watched.push({ kind: 'orden', command: text(field(input, 'command'), 5000) });
        if (TOOLS[name]?.kind === 'Editar') {
          const key = TOOLS[name]?.key ?? 'file_path';
          watched.push({ kind: 'archivo', path: text(field(input, key), 1000) });
        }
      }
      return watched;
    },

    feed(line) {
      const type = field(line, 'type');
      if (type === 'assistant') {
        const message = field(line, 'message');
        return [...liveUsage(message), ...assistantEvents(field(message, 'content'))];
      }
      // Lo que devuelve cada herramienta: de las órdenes de terminal, si salieron bien.
      if (type === 'user') return toolResults(field(field(line, 'message'), 'content'));
      if (type === 'system' && field(line, 'subtype') === 'init') {
        const started = sessionId(field(line, 'session_id'));
        const events: LiveEvent[] = [];
        // Se cuenta ya: si la app se cierra a mitad, esta sesión se puede reanudar.
        if (started && started !== session) events.push({ kind: 'sesion', sessionId: started });
        session = started ?? session;
        const model = text(field(line, 'model'), 80);
        if (model) events.push({ kind: 'modelo', model });
        return events;
      }
      if (type === 'rate_limit_event') {
        const limits = claudeRateLimit(line, Date.now());
        return limits ? [{ kind: 'cuota', limits }] : [];
      }
      if (type === 'system' && field(line, 'subtype') === 'api_retry') {
        return [
          { kind: 'nota', text: `Reintentando (${text(field(line, 'error'), 100) || 'error'})…` },
        ];
      }
      if (type === 'result') {
        const u = field(line, 'usage');
        const usage: Usage = {
          inputTokens:
            count(field(u, 'input_tokens')) + count(field(u, 'cache_creation_input_tokens')),
          cachedTokens: count(field(u, 'cache_read_input_tokens')),
          outputTokens: count(field(u, 'output_tokens')),
          costUsd:
            typeof field(line, 'total_cost_usd') === 'number'
              ? Number(field(line, 'total_cost_usd'))
              : null,
        };
        result = {
          isError: field(line, 'is_error') === true,
          text: text(field(line, 'result'), 16_000) || null,
          usage,
        };
        const events: LiveEvent[] = [{ kind: 'uso', usage }];
        const denials = field(line, 'permission_denials');
        session = sessionId(field(line, 'session_id')) ?? session;
        if (Array.isArray(denials)) denied = firstDenial(denials);
        if (Array.isArray(denials) && denials.length > 0) {
          events.push({
            kind: 'aviso',
            text:
              denials.length === 1
                ? 'Se le negó 1 acción que habría necesitado permiso.'
                : `Se le negaron ${denials.length} acciones que habrían necesitado permiso.`,
          });
        }
        return events;
      }
      return [];
    },

    finish(exitCode) {
      const ok = exitCode === 0 && result !== null && !result.isError;
      return {
        ok,
        summary: result?.text ?? lastMessage,
        error: ok
          ? null
          : ((result?.isError ? result.text : null) ??
            texts().cli.exit('Claude Code', String(exitCode ?? '?'))),
        usage: result?.usage ?? null,
        sessionId: session,
        denied,
      };
    },
  };

  /** Lo primero que se le negó y aún no has contestado, como una petición de permiso. */
  function firstDenial(denials: unknown[]): PermissionRequest | null {
    for (const denial of denials) {
      const name = text(field(denial, 'tool_name'), 60);
      const input = field(denial, 'tool_input');
      if (!name) continue;
      const target = name === 'Bash' ? field(input, 'command') : deniedPath(input);
      if (typeof target === 'string' && refused(target)) continue;
      const command =
        name === 'Bash'
          ? text(field(input, 'command'), 300)
          : relative(text(deniedPath(input), 300), cwd) || name;
      if (command) {
        return {
          tool: name,
          command,
          reason: text(field(input, 'description'), 300),
          what: (name === 'Bash'
            ? describeCommand(command)
            : `Usar la herramienta ${name} (${command.slice(0, 120)})`
          ).slice(0, 300),
          ...(field(input, UNSANDBOXED) === true ? { unsandboxed: true } : {}),
        };
      }
    }
    return null;
  }

  /** Los tokens en vivo, mensaje a mensaje (al final llega el total exacto). */
  function liveUsage(message: unknown): LiveEvent[] {
    const id = text(field(message, 'id'), 120);
    const u = field(message, 'usage');
    if (!id || typeof u !== 'object' || u === null) return [];
    perMessage.set(id, {
      inputTokens: count(field(u, 'input_tokens')) + count(field(u, 'cache_creation_input_tokens')),
      cachedTokens: count(field(u, 'cache_read_input_tokens')),
      outputTokens: count(field(u, 'output_tokens')),
      costUsd: null,
    });
    const total: Usage = { inputTokens: 0, cachedTokens: 0, outputTokens: 0, costUsd: null };
    for (const one of perMessage.values()) {
      total.inputTokens += one.inputTokens;
      total.cachedTokens += one.cachedTokens;
      total.outputTokens += one.outputTokens;
    }
    return [{ kind: 'uso', usage: total }];
  }

  /** Cómo salieron las órdenes de terminal: Claude Code marca is_error si fallan. */
  function toolResults(content: unknown): LiveEvent[] {
    if (!Array.isArray(content)) return [];
    const events: LiveEvent[] = [];
    for (const block of content) {
      if (field(block, 'type') !== 'tool_result') continue;
      const id = text(field(block, 'tool_use_id'), 120);
      const command = commands.get(id);
      if (command === undefined) continue;
      commands.delete(id);
      // Negada (por permiso, el guardia o la lista negra): no llegó a ejecutarse.
      if (field(block, 'is_error') === true && notRun(resultText(field(block, 'content'))))
        continue;
      events.push({
        kind: 'resultado',
        command: command.slice(0, 500),
        ok: field(block, 'is_error') !== true,
      });
    }
    return events;
  }

  function assistantEvents(content: unknown): LiveEvent[] {
    if (!Array.isArray(content)) return [];
    const events: LiveEvent[] = [];
    for (const block of content) {
      const kind = field(block, 'type');
      if (kind === 'text') {
        const message = text(field(block, 'text'), 20_000);
        if (message.trim()) {
          lastMessage = message.slice(0, 16_000);
          events.push({ kind: 'mensaje', text: message });
        }
      } else if (kind === 'tool_use') {
        const name = text(field(block, 'name'), 80);
        if (name === 'TodoWrite') continue;
        const known = TOOLS[name];
        const input = field(block, 'input');
        if (known) {
          const target = text(field(input, known.key));
          const id = text(field(block, 'id'), 120);
          if (known.kind === 'Terminal' && id && commands.size < 200) commands.set(id, target);
          events.push(tool(known.kind, known.kind === 'Terminal' ? target : relative(target, cwd)));
        } else {
          events.push(tool('Otra', name, text(field(input, 'description'), 200)));
        }
      }
    }
    return events;
  }
}
