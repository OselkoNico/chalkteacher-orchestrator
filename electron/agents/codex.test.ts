import { describe, expect, it } from 'vitest';
import { codexArgs, createCodexParser } from './codex';

const CWD = '/tmp/aula/T1';

describe('Codex', () => {
  it('se lanza sin preguntar, solo escribiendo en su carpeta y con el encargo por stdin', () => {
    const args = codexArgs('alta');
    expect(args.slice(0, 4)).toEqual(['exec', '--json', '--sandbox', 'workspace-write']);
    expect(args).toContain('model_reasoning_effort="high"');
    expect(args.at(-1)).toBe('-');
    expect(args).not.toContain('--dangerously-bypass-approvals-and-sandbox');
  });

  it('traduce mensajes, comandos y archivos y suma los tokens', () => {
    const parser = createCodexParser(CWD);
    const events = [
      { type: 'thread.started', thread_id: 'x' },
      {
        type: 'item.completed',
        item: { type: 'command_execution', command: 'bash -lc npm test', exit_code: 1 },
      },
      {
        type: 'item.completed',
        item: {
          type: 'file_change',
          changes: [
            { path: `${CWD}/src/a.ts`, kind: 'update' },
            { path: `${CWD}/src/b.ts`, kind: 'add' },
          ],
        },
      },
      { type: 'item.completed', item: { type: 'reasoning', text: 'no se enseña' } },
      { type: 'item.completed', item: { type: 'agent_message', text: 'Listo.' } },
      {
        type: 'turn.completed',
        usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 3 },
      },
      {
        type: 'turn.completed',
        usage: { input_tokens: 5, cached_input_tokens: 1, output_tokens: 2 },
      },
    ].flatMap((line) => parser.feed(line));

    expect(events).toEqual([
      { kind: 'herramienta', tool: 'Terminal', target: 'npm test', detail: 'falló (1)' },
      { kind: 'herramienta', tool: 'Editar', target: 'src/a.ts', detail: 'cambiado' },
      { kind: 'herramienta', tool: 'Editar', target: 'src/b.ts', detail: 'nuevo' },
      { kind: 'mensaje', text: 'Listo.' },
      { kind: 'uso', usage: { inputTokens: 6, cachedTokens: 4, outputTokens: 3, costUsd: null } },
      { kind: 'uso', usage: { inputTokens: 10, cachedTokens: 5, outputTokens: 5, costUsd: null } },
    ]);
    expect(parser.finish(0)).toEqual({
      ok: true,
      summary: 'Listo.',
      error: null,
      usage: { inputTokens: 10, cachedTokens: 5, outputTokens: 5, costUsd: null },
      sessionId: null,
      denied: null,
    });
  });

  it('un turno fallido es un fallo aunque el proceso salga bien', () => {
    const parser = createCodexParser(CWD);
    parser.feed({ type: 'turn.failed', error: { message: 'Sin cuota' } });
    expect(parser.finish(0)).toMatchObject({ ok: false, error: 'Sin cuota' });
  });

  it('ignora lo que no entiende sin romperse', () => {
    const parser = createCodexParser(CWD);
    expect(parser.feed(null)).toEqual([]);
    expect(
      parser.feed({ type: 'item.completed', item: { type: 'file_change', changes: 'x' } }),
    ).toEqual([]);
    expect(parser.finish(1)).toMatchObject({ ok: false, usage: null });
  });
});

describe('Codex y los permisos', () => {
  it('al aprobar sigue su sesión con red en ese turno y sin salir de su carpeta', () => {
    const args = codexArgs('alta', {
      sessionId: '0199aaaa-bbbb-cccc',
      permission: { tool: 'Bash', command: 'npm ci', reason: '' },
    });
    expect(args.slice(0, 3)).toEqual(['exec', 'resume', '--json']);
    expect(args).toContain('sandbox_mode="workspace-write"');
    expect(args).toContain('sandbox_workspace_write.network_access=true');
    expect(args).toContain('model_reasoning_effort="high"');
    expect(args.slice(-2)).toEqual(['0199aaaa-bbbb-cccc', '-']);
    expect(args.join(' ')).not.toContain('dangerously');
  });
});
