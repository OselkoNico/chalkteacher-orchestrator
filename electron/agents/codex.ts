import type { LiveEvent } from '../../src/core/live';
import type { Effort, Usage } from '../../src/core/types';
import type { PermissionRequest } from '../../src/core/permissions';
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
import { shellInvocation, shellWords, type Shell } from '../../src/core/windowsShell';
import { windowsSandboxArgs } from './codexSandbox';

/**
 * Codex CLI en modo no interactivo: `codex exec --json`. Escribe solo dentro
 * de la carpeta de la tarea (sandbox workspace-write, sin red) y nunca pide
 * permiso: lo que no está permitido, simplemente falla. Usa la sesión que ya
 * tengas iniciada en el CLI; la app no lee ni toca credenciales.
 */

const EFFORT: Record<Effort, string> = { baja: 'low', media: 'medium', alta: 'high' };

export function codexArgs(
  effort: Effort,
  resume: { sessionId: string; permission: PermissionRequest | null } | null = null,
  model: string | null = null,
  /** En Windows, qué sandbox usa Codex (codexSandbox.ts). */
  windows: readonly string[] = windowsSandboxArgs(),
): string[] {
  // El modelo ya viene validado (ModelNameSchema: sin comillas ni espacios).
  const common = [
    '--json',
    '-c',
    `model_reasoning_effort="${EFFORT[effort]}"`,
    ...(model ? ['-c', `model="${model}"`] : []),
    ...windows,
  ];
  if (resume) {
    // Al aprobarle un permiso, la orden ya la ha ejecutado la app (approved.ts):
    // sigue su misma sesión con el mismo sandbox de siempre, sin red.
    return [
      'exec',
      'resume',
      ...common,
      '-c',
      'sandbox_mode="workspace-write"',
      resume.sessionId,
      // El mensaje llega por la entrada estándar: así nunca se confunde con una opción.
      '-',
    ];
  }
  // El encargo llega por la entrada estándar: así nunca se confunde con una opción.
  return ['exec', '--json', '--sandbox', 'workspace-write', ...common.slice(1), '-'];
}

const CHANGE_KIND: Record<string, string> = { add: 'nuevo', delete: 'borrado', update: 'cambiado' };

export function createCodexParser(cwd: string): CliParser {
  const usage: Usage = { inputTokens: 0, cachedTokens: 0, outputTokens: 0, costUsd: null };
  let lastMessage: string | null = null;
  let failure: string | null = null;
  let lastError: string | null = null;
  let turns = 0;
  let thread: string | null = null;

  return {
    watch(line) {
      const item = field(line, 'item');
      const type = field(line, 'type');
      // La orden se ve al empezar: así el vigilante la para mientras se ejecuta.
      if (type === 'item.started' && field(item, 'type') === 'command_execution') {
        // Entera, con su `zsh -lc '…'`: la lista negra sabe mirar dentro del guion.
        // En Windows se saca de su PowerShell, que escapa las comillas de otra manera.
        const command = text(field(item, 'command'), 5000);
        const script = windowsScript(command);
        return [
          script
            ? { kind: 'orden', command: script.text, shell: script.shell }
            : { kind: 'orden', command },
        ];
      }
      // Los archivos, en cuanto los cambia (antes de que tú lo revises).
      if (type === 'item.completed' && field(item, 'type') === 'file_change') {
        const changes = field(item, 'changes');
        if (!Array.isArray(changes)) return [];
        return changes.map((change): Watched => ({
          kind: 'archivo',
          path: text(field(change, 'path'), 1000),
        }));
      }
      return [];
    },

    feed(line) {
      const type = field(line, 'type');
      if (type === 'thread.started') {
        const started = sessionId(field(line, 'thread_id'));
        if (!started || started === thread) return [];
        thread = started;
        // Se cuenta ya: si la app se cierra a mitad, esta sesión se puede reanudar.
        return [{ kind: 'sesion', sessionId: started }];
      }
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
        failure = text(field(field(line, 'error'), 'message'), 2000) || texts().cli.codexTurn;
        return [{ kind: 'aviso', text: failure }];
      }
      if (type === 'error') {
        // Codex usa «error» también para avisos sin importancia (arranque, reconexiones).
        // Si el turno falla de verdad, llega turn.failed, que sí sale en rojo.
        lastError = text(field(line, 'message'), 2000) || texts().cli.codexError;
        return [{ kind: 'nota', text: lastError }];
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
          : (failure ?? lastError ?? texts().cli.exit('Codex', String(exitCode ?? '?'))),
        usage: turns > 0 ? usage : null,
        sessionId: thread,
        // Codex no cuenta permisos negados: lo que no puede, falla. Pide con la línea PERMISO.
        denied: null,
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
        const command = shellScript(text(field(item, 'command')));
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
        // Un elemento «error» no corta el turno: es un aviso de paso (p. ej. de sus hooks).
        return [{ kind: 'nota', text: text(field(item, 'message'), 2000) }];
      default:
        // El razonamiento y la lista de pasos no se enseñan: ruido y más texto que mover.
        return [];
    }
  }
}

/**
 * Codex cuenta las órdenes como `/bin/zsh -lc '…'`: se quita el envoltorio,
 * con sus comillas, para leerlas (y para reconocer las pruebas).
 */
export function shellScript(command: string): string {
  const windows = windowsScript(command);
  if (windows) return windows.text;
  const script = command.replace(/^(?:\/bin\/)?(?:ba|z)?sh -lc /, '');
  const quoted = /^(['"])([\s\S]*)\1$/.exec(script);
  return quoted?.[2] ?? script;
}

/** Lo que ejecuta `"C:\\…\\pwsh.exe" -Command '…'` (o cmd, o el bash de Git), y con qué shell. */
function windowsScript(command: string): { shell: Shell; text: string } | null {
  if (!/^"?([A-Za-z]:\\|(pwsh|powershell|cmd)(\.exe)?\s)/i.test(command)) return null;
  const inside = shellInvocation(shellWords(command));
  return inside === 'escondida' ? null : inside;
}
