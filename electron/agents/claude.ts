import type { LiveEvent } from '../../src/core/live';
import type { Effort, Usage } from '../../src/core/types';
import type { PermissionRequest } from '../../src/core/permissions';
import { count, field, relative, sessionId, text, tool, type CliParser } from './parser';

/**
 * Claude Code en modo no interactivo: `claude -p --output-format stream-json`.
 * Edita archivos sin preguntar (acceptEdits) y nadie contesta permisos
 * (`--permission-prompts none`): lo que necesitaría permiso se deniega y el
 * alumno sigue sin ello. Solo puede ejecutar las pruebas y mirar git. Usa la
 * sesión que ya tengas iniciada en Claude Code; la app no lee credenciales.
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
const DISALLOWED = ['Bash(git commit *)', 'Bash(git push *)', 'Bash(git checkout *)'];

/** Cómo se le concede a Claude Code lo que pidió: la orden exacta, nunca un comodín. */
export function claudeAllowRule(permission: PermissionRequest): string | null {
  if (permission.command.includes(',') || /[()]/.test(permission.command)) return null;
  return permission.tool === 'Bash' ? `Bash(${permission.command})` : permission.tool;
}

export function claudeArgs(
  effort: Effort,
  resume: { sessionId: string; permission: PermissionRequest } | null = null,
): string[] {
  const allowed = [...ALLOWED];
  const rule = resume ? claudeAllowRule(resume.permission) : null;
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
    '--allowedTools',
    allowed.join(','),
    '--disallowedTools',
    DISALLOWED.join(','),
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

export function createClaudeParser(cwd: string): CliParser {
  let result: { isError: boolean; text: string | null; usage: Usage } | null = null;
  let lastMessage: string | null = null;
  let session: string | null = null;
  let denied: PermissionRequest | null = null;

  return {
    feed(line) {
      const type = field(line, 'type');
      if (type === 'assistant') return assistantEvents(field(field(line, 'message'), 'content'));
      if (type === 'system' && field(line, 'subtype') === 'init') {
        session = sessionId(field(line, 'session_id')) ?? session;
        const model = text(field(line, 'model'), 80);
        return model ? [{ kind: 'modelo', model }] : [];
      }
      if (type === 'system' && field(line, 'subtype') === 'api_retry') {
        return [
          { kind: 'aviso', text: `Reintentando (${text(field(line, 'error'), 100) || 'error'})…` },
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
            text: `Se le negaron ${denials.length} acciones que habrían necesitado permiso.`,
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
            `Claude Code terminó con el código ${exitCode ?? '?'}.`),
        usage: result?.usage ?? null,
        sessionId: session,
        denied,
      };
    },
  };

  /** Lo primero que se le negó, como una petición de permiso. */
  function firstDenial(denials: unknown[]): PermissionRequest | null {
    for (const denial of denials) {
      const name = text(field(denial, 'tool_name'), 60);
      const input = field(denial, 'tool_input');
      if (!name) continue;
      const command =
        name === 'Bash'
          ? text(field(input, 'command'), 300)
          : relative(
              text(field(input, 'file_path') ?? field(input, 'url') ?? field(input, 'path'), 300),
              cwd,
            ) || name;
      if (command) return { tool: name, command, reason: text(field(input, 'description'), 300) };
    }
    return null;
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
          events.push(tool(known.kind, known.kind === 'Terminal' ? target : relative(target, cwd)));
        } else {
          events.push(tool('Otra', name, text(field(input, 'description'), 200)));
        }
      }
    }
    return events;
  }
}
