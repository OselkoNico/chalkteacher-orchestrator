import { describe, expect, it } from 'vitest';
import { codexArgs, createCodexParser, shellScript } from './codex';

const CWD = '/tmp/aula/T1';

describe('Codex', () => {
  it('se lanza sin preguntar, solo escribiendo en su carpeta y con el encargo por stdin', () => {
    const args = codexArgs('alta');
    expect(args.slice(0, 4)).toEqual(['exec', '--json', '--sandbox', 'workspace-write']);
    expect(args).toContain('model_reasoning_effort="high"');
    expect(args.at(-1)).toBe('-');
    expect(args).not.toContain('--dangerously-bypass-approvals-and-sandbox');
    expect(args.join(' ')).not.toContain('model=');
  });

  it('con el modelo de su nivel, se lo pasa al CLI (también al seguir una sesión)', () => {
    expect(codexArgs('baja', null, 'gpt-6.2-mini').join(' ')).toContain('-c model="gpt-6.2-mini"');
    const resumed = codexArgs('baja', { sessionId: 'sesion-1', permission: null }, 'gpt-6.2-mini');
    expect(resumed.join(' ')).toContain('-c model="gpt-6.2-mini"');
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
  it('al aprobar sigue su sesión sin red: la orden ya la ejecutó la app', () => {
    const args = codexArgs('alta', {
      sessionId: '0199aaaa-bbbb-cccc',
      permission: { tool: 'Bash', command: 'npm ci', reason: '', what: '' },
    });
    expect(args.slice(0, 3)).toEqual(['exec', 'resume', '--json']);
    expect(args).toContain('sandbox_mode="workspace-write"');
    expect(args.join(' ')).not.toContain('network_access');
    expect(args).toContain('model_reasoning_effort="high"');
    expect(args.slice(-2)).toEqual(['0199aaaa-bbbb-cccc', '-']);
    expect(args.join(' ')).not.toContain('dangerously');
  });
});

describe('Codex y el vigilante', () => {
  it('ve la orden al empezar y los archivos al cambiarlos', () => {
    const parser = createCodexParser('/tmp/t1');
    expect(
      parser.watch?.({
        type: 'item.started',
        item: { type: 'command_execution', command: "bash -lc 'git push'" },
      }),
    ).toEqual([{ kind: 'orden', command: "bash -lc 'git push'" }]);
    expect(
      parser.watch?.({
        type: 'item.completed',
        item: { type: 'file_change', changes: [{ path: '/tmp/t1/a.ts', kind: 'update' }] },
      }),
    ).toEqual([{ kind: 'archivo', path: '/tmp/t1/a.ts' }]);
  });
});

describe('Codex y sus avisos de paso', () => {
  it('los avisos de arranque no salen como error; el fallo del turno, sí', () => {
    const parser = createCodexParser('/tmp/t1');
    const warning =
      'clamping SessionEnd hook timeout to 3s in /Users/o/.codex/plugins/cache/x/hooks/hooks.json';
    expect(parser.feed({ type: 'error', message: warning })).toEqual([
      { kind: 'nota', text: warning },
    ]);
    expect(
      parser.feed({ type: 'item.completed', item: { type: 'error', message: warning } }),
    ).toEqual([{ kind: 'nota', text: warning }]);
    expect(parser.feed({ type: 'turn.failed', error: { message: 'Sin cuota' } })).toEqual([
      { kind: 'aviso', text: 'Sin cuota' },
    ]);
  });
});

describe('órdenes de Codex', () => {
  it('quita el envoltorio del shell con sus comillas, como lo cuenta Codex de verdad', () => {
    expect(shellScript("/bin/zsh -lc 'npm test'")).toBe('npm test');
    expect(shellScript('/bin/zsh -lc "git status --short && rg --files"')).toBe(
      'git status --short && rg --files',
    );
    expect(shellScript('bash -lc npm test')).toBe('npm test');
  });

  it('en Windows, las saca de PowerShell y dice con qué shell van', () => {
    const command =
      '"C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe" -Command \'npm test; git push\'';
    expect(shellScript(command)).toBe('npm test; git push');
    const watch = (raw: string) =>
      createCodexParser('C:\\T1').watch?.({
        type: 'item.started',
        item: { type: 'command_execution', command: raw },
      });
    expect(watch(command)).toEqual([
      { kind: 'orden', command: 'npm test; git push', shell: 'powershell' },
    ]);
    expect(watch('cmd.exe /c "del a.txt"')).toEqual([
      { kind: 'orden', command: 'del a.txt', shell: 'cmd' },
    ]);
    // Con la orden escondida, llega entera: la lista negra la prohíbe.
    expect(watch('powershell.exe -EncodedCommand ZwA=')).toEqual([
      { kind: 'orden', command: 'powershell.exe -EncodedCommand ZwA=' },
    ]);
  });

  it('en Windows pide el sandbox que corta la red', () => {
    const windows = ['-c', 'windows.sandbox="elevated"'];
    expect(codexArgs('alta', null, null, windows).join(' ')).toContain(windows.join(' '));
    const resumed = codexArgs('alta', { sessionId: 's1', permission: null }, null, windows);
    expect(resumed.join(' ')).toContain(windows.join(' '));
    expect(resumed.slice(-2)).toEqual(['s1', '-']);
  });
});
