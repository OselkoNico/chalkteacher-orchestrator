import { describe, expect, it } from 'vitest';
import { claudeArgs, createClaudeParser } from './claude';

const CWD = '/tmp/aula/T2';

describe('Claude Code', () => {
  it('edita sin preguntar, nadie contesta permisos y no puede hacer commit', () => {
    const args = claudeArgs('baja');
    expect(args).toEqual(
      expect.arrayContaining(['-p', '--output-format', 'stream-json', '--verbose']),
    );
    expect(args.join(' ')).toContain('--permission-mode acceptEdits');
    expect(args.join(' ')).toContain('--permission-prompts none');
    expect(args.join(' ')).toContain('--effort low');
    expect(args[args.indexOf('--disallowedTools') + 1]).toContain('Bash(git commit *)');
    expect(args).not.toContain('--bare'); // --bare no usa la sesión de tu suscripción
    expect(args).not.toContain('--dangerously-skip-permissions');
    expect(args).not.toContain('--model');
  });

  it('con el modelo de su nivel, se lo pasa al CLI', () => {
    const args = claudeArgs('alta', null, null, 'opus');
    expect(args[args.indexOf('--model') + 1]).toBe('opus');
    expect(args.join(' ')).toContain('--effort high');
  });

  it('cuenta si una orden de terminal salió bien o falló', () => {
    const parser = createClaudeParser(CWD);
    const feed = (line: unknown) => parser.feed(line);
    feed({
      type: 'assistant',
      message: {
        content: [
          { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'npm test' } },
          { type: 'tool_use', id: 'toolu_2', name: 'Read', input: { file_path: `${CWD}/a.ts` } },
        ],
      },
    });
    const events = feed({
      type: 'user',
      message: {
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_2', content: 'código' },
          { type: 'tool_result', tool_use_id: 'toolu_1', content: 'Exit code 1', is_error: true },
        ],
      },
    });
    expect(events).toEqual([{ kind: 'resultado', command: 'npm test', ok: false }]);
    // Una orden negada no llegó a ejecutarse: no cuenta como prueba fallida.
    feed({
      type: 'assistant',
      message: {
        content: [
          { type: 'tool_use', id: 'toolu_3', name: 'Bash', input: { command: 'npm test 2>&1' } },
        ],
      },
    });
    expect(
      feed({
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'toolu_3',
              is_error: true,
              content: "Claude requested permissions to use Bash, but you haven't granted it yet.",
            },
          ],
        },
      }),
    ).toEqual([]);
    // Un fallo de verdad («Exit code N») cuenta, aunque su salida hable de hooks.
    feed({
      type: 'assistant',
      message: {
        content: [
          { type: 'tool_use', id: 'toolu_4', name: 'Bash', input: { command: 'npm test' } },
        ],
      },
    });
    expect(
      feed({
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'toolu_4',
              is_error: true,
              content: 'Exit code 1\nFAIL useHook.test.ts: hook denied',
            },
          ],
        },
      }),
    ).toEqual([{ kind: 'resultado', command: 'npm test', ok: false }]);
    // Cada orden se cuenta una sola vez.
    expect(
      feed({
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1' }] },
      }),
    ).toEqual([]);
  });

  it('traduce texto y herramientas y lee el consumo del resultado', () => {
    const parser = createClaudeParser(CWD);
    const events = [
      { type: 'system', subtype: 'init', model: 'claude-opus-5-5' },
      {
        type: 'assistant',
        message: {
          content: [
            { type: 'text', text: 'Miro el archivo.' },
            { type: 'tool_use', name: 'Read', input: { file_path: `${CWD}/src/a.ts` } },
            { type: 'tool_use', name: 'Edit', input: { file_path: `${CWD}/src/a.ts` } },
            { type: 'tool_use', name: 'Bash', input: { command: 'npm test' } },
            { type: 'tool_use', name: 'TodoWrite', input: {} },
            { type: 'tool_use', name: 'Agent', input: { description: 'buscar usos' } },
          ],
        },
      },
      { type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } },
      {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'He cambiado a.ts.',
        total_cost_usd: 0.12,
        usage: {
          input_tokens: 100,
          cache_creation_input_tokens: 50,
          cache_read_input_tokens: 400,
          output_tokens: 30,
        },
        permission_denials: [{ tool_name: 'Bash' }],
      },
    ].flatMap((line) => parser.feed(line));

    expect(events).toEqual([
      { kind: 'modelo', model: 'claude-opus-5-5' },
      { kind: 'mensaje', text: 'Miro el archivo.' },
      { kind: 'herramienta', tool: 'Leer', target: 'src/a.ts', detail: '' },
      { kind: 'herramienta', tool: 'Editar', target: 'src/a.ts', detail: '' },
      { kind: 'herramienta', tool: 'Terminal', target: 'npm test', detail: '' },
      { kind: 'herramienta', tool: 'Otra', target: 'Agent', detail: 'buscar usos' },
      {
        kind: 'uso',
        usage: { inputTokens: 150, cachedTokens: 400, outputTokens: 30, costUsd: 0.12 },
      },
      { kind: 'aviso', text: 'Se le negó 1 acción que habría necesitado permiso.' },
    ]);
    expect(parser.finish(0)).toMatchObject({ ok: true, summary: 'He cambiado a.ts.', error: null });
  });

  it('sin sesión iniciada, el error del resultado llega tal cual', () => {
    // Salida real de `claude -p` sin haber iniciado sesión (Claude Code 2.1.337).
    const parser = createClaudeParser(CWD);
    parser.feed({ type: 'system', subtype: 'init' });
    parser.feed({
      type: 'result',
      subtype: 'success',
      is_error: true,
      result: 'Authentication error · Claude Code isn’t signed in',
      total_cost_usd: 0,
      usage: {
        input_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        output_tokens: 0,
      },
    });
    expect(parser.finish(1)).toMatchObject({
      ok: false,
      error: 'Authentication error · Claude Code isn’t signed in',
    });
  });

  it('si el proceso muere sin resultado, lo dice', () => {
    const parser = createClaudeParser(CWD);
    expect(parser.finish(143)).toMatchObject({
      ok: false,
      error: 'Claude Code terminó con el código 143.',
    });
  });
});

describe('Claude Code y los permisos', () => {
  it('cuenta lo que se le negó y su sesión, y al aprobar sigue la sesión sin concederle la orden', () => {
    const parser = createClaudeParser(CWD);
    parser.feed({ type: 'system', subtype: 'init', session_id: 'sesion-abc-123', model: 'x' });
    parser.feed({
      type: 'result',
      is_error: false,
      result: 'No pude instalar.',
      usage: {},
      permission_denials: [{ tool_name: 'Bash', tool_input: { command: 'npm ci' } }],
    });
    expect(parser.finish(0)).toMatchObject({
      sessionId: 'sesion-abc-123',
      denied: { tool: 'Bash', command: 'npm ci' },
    });

    const args = claudeArgs('media', {
      sessionId: 'sesion-abc-123',
      permission: { tool: 'Bash', command: 'npm ci', reason: '', what: '' },
    });
    expect(args.slice(0, 2)).toEqual(['--resume', 'sesion-abc-123']);
    // La orden aprobada la ejecuta la app: a Claude no se le concede.
    expect(args[args.indexOf('--allowedTools') + 1]).not.toContain('Bash(npm ci)');
    expect(args.join(' ')).toContain('--effort medium');
  });
});

describe('lo que ya has denegado en vivo', () => {
  it('no se vuelve a pedir al acabar; lo que se quedó sin respuesta, sí', () => {
    const finish = (refused: string[]) => {
      const parser = createClaudeParser(CWD, (target) => refused.includes(target));
      parser.feed({
        type: 'result',
        is_error: false,
        result: 'Hecho sin eso.',
        usage: {},
        permission_denials: [
          { tool_name: 'Bash', tool_input: { command: 'cat /otra/nota.txt' } },
          { tool_name: 'Read', tool_input: { file_path: '/otra/b.txt' } },
        ],
      });
      return parser.finish(0).denied;
    };
    expect(finish([])).toMatchObject({ command: 'cat /otra/nota.txt' });
    expect(finish(['cat /otra/nota.txt'])).toMatchObject({ tool: 'Read' });
    expect(finish(['cat /otra/nota.txt', '/otra/b.txt'])).toBeNull();
  });
});

describe('Claude Code y el guardia', () => {
  it('lleva el hook del guardia en --settings y sigue sin poder hacer push', () => {
    const args = claudeArgs('baja', null, '{"hooks":{}}');
    expect(args[args.indexOf('--settings') + 1]).toBe('{"hooks":{}}');
    expect(args[args.indexOf('--disallowedTools') + 1]).toContain('Bash(git push *)');
  });

  it('el vigilante ve las órdenes y los archivos antes de que se ejecuten', () => {
    const parser = createClaudeParser('/tmp/t1');
    expect(
      parser.watch?.({
        type: 'assistant',
        message: {
          content: [
            { type: 'tool_use', name: 'Bash', input: { command: 'git push' } },
            { type: 'tool_use', name: 'Write', input: { file_path: '/tmp/t1/.husky/pre-commit' } },
          ],
        },
      }),
    ).toEqual([
      { kind: 'orden', command: 'git push' },
      { kind: 'archivo', path: '/tmp/t1/.husky/pre-commit' },
    ]);
  });

  it('cuenta tus límites de 5 horas y semanal del rate_limit_event', () => {
    const parser = createClaudeParser(CWD);
    const [event] = parser.feed({
      type: 'rate_limit_event',
      rate_limit_info: {
        status: 'allowed',
        unifiedWindows: {
          five_hour: { utilization: 0.37, resetsAt: 1796844600 },
          seven_day: { utilization: 0.14, resetsAt: 1797386400 },
        },
      },
    });
    expect(event).toMatchObject({
      kind: 'cuota',
      limits: {
        fiveHour: { usedPercent: 37, resetsAt: 1796844600_000 },
        weekly: { usedPercent: 14, resetsAt: 1797386400_000 },
      },
    });
    expect(parser.feed({ type: 'rate_limit_event', rate_limit_info: {} })).toEqual([]);
  });
});
