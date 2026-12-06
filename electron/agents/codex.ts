import type { LiveEvent } from '../../src/core/live';
import type { Effort, Usage } from '../../src/core/types';
import { count, field, relative, text, tool, type CliParser } from './parser';

/**
 * Codex CLI en modo no interactivo: `codex exec --json`. Escribe solo dentro
 * de la carpeta de la tarea (sandbox workspace-write, sin red) y nunca pide
 * permiso: lo que no está permitido, simplemente falla. Usa la sesión que ya
 * tengas iniciada en el CLI; la app no lee ni toca credenciales.
 */

const EFFORT: Record<Effort, string> = { baja: 'low', media: 'medium', alta: 'high' };

export function codexArgs(effort: Effort): string[] {
  return [
    'exec',
    '--json',
    '--sandbox',
    'workspace-write',
    '-c',
    `model_reasoning_effort="${EFFORT[effort]}"`,
    // El encargo llega por la entrada estándar: así nunca se confunde con una opción.
    '-',
  ];
}

const CHANGE_KIND: Record<string, string> = { add: 'nuevo', delete: 'borrado', update: 'cambiado' };

export function createCodexParser(cwd: string): CliParser {
  const usage: Usage = { inputTokens: 0, cachedTokens: 0, outputTokens: 0, costUsd: null };
  let lastMessage: string | null = null;
  let failure: string | null = null;
  let lastError: string | null = null;
  let turns = 0;

  return {
    feed(line) {
      const type = field(line, 'type');
      if (type === 'item.completed') return itemEvents(field(line, 'item'));
      if (type === 'turn.completed') {
        turns += 1;
        const u = field(line, 'usage');
        // En Codex, input_tokens ya incluye los que vienen de caché: se separan.
        const input = count(field(u, 'input_tokens'));
        const cached = Math.min(input, count(field(u, 'cached_input_tokens')));
        usage.inputTokens += input - cached;
        usage.cachedTokens += cached;
        usage.outputTokens += count(field(u, 'output_tokens'));
        return [{ kind: 'uso', usage: { ...usage } }];
      }
      if (type === 'turn.failed') {
        failure = text(field(field(line, 'error'), 'message'), 2000) || 'El turno falló.';
        return [{ kind: 'aviso', text: failure }];
      }
      if (type === 'error') {
        lastError = text(field(line, 'message'), 2000) || 'Error de Codex.';
        return [{ kind: 'aviso', text: lastError }];
      }
      return [];
    },

    finish(exitCode) {
      const ok = exitCode === 0 && failure === null && turns > 0;
      return {
        ok,
        summary: lastMessage,
        error: ok
          ? null
          : (failure ?? lastError ?? `Codex terminó con el código ${exitCode ?? '?'}.`),
        usage: turns > 0 ? usage : null,
      };
    },
  };

  function itemEvents(item: unknown): LiveEvent[] {
    switch (field(item, 'type')) {
      case 'agent_message': {
        const message = text(field(item, 'text'), 20_000);
        if (!message) return [];
        lastMessage = message.slice(0, 16_000);
        return [{ kind: 'mensaje', text: message }];
      }
      case 'command_execution': {
        const command = text(field(item, 'command')).replace(/^(?:\/bin\/)?(?:ba|z)?sh -lc /, '');
        const exit = field(item, 'exit_code');
        return [tool('Terminal', command, exit === 0 ? 'bien' : `falló (${String(exit ?? '?')})`)];
      }
      case 'file_change': {
        const changes = field(item, 'changes');
        if (!Array.isArray(changes)) return [];
        return changes.map((change) =>
          tool(
            'Editar',
            relative(text(field(change, 'path')), cwd),
            CHANGE_KIND[text(field(change, 'kind'))] ?? 'cambiado',
          ),
        );
      }
      case 'mcp_tool_call':
        return [tool('Otra', `${text(field(item, 'server'))}.${text(field(item, 'tool'))}`)];
      case 'web_search':
        return [tool('Buscar', text(field(item, 'query')))];
      case 'error':
        return [{ kind: 'aviso', text: text(field(item, 'message'), 2000) }];
      default:
        // El razonamiento y la lista de pasos no se enseñan: ruido y más texto que mover.
        return [];
    }
  }
}
