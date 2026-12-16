import { describe, expect, it } from 'vitest';
import {
  matchingCommands,
  parseEffort,
  parseSlash,
  pickModel,
  SLASH_COMMANDS,
} from './slashCommands';

describe('parseSlash', () => {
  it('reconoce el comando y lo que va detrás', () => {
    const parsed = parseSlash('  /model sonnet  ', 'claude');
    expect(parsed.kind).toBe('command');
    if (parsed.kind !== 'command') return;
    expect(parsed.command.action).toBe('model');
    expect(parsed.args).toBe('sonnet');
  });

  it('cada IA tiene los suyos: /new limpia en Codex y /effort solo existe en Claude Code', () => {
    const codexNew = parseSlash('/new', 'codex');
    expect(codexNew.kind === 'command' && codexNew.command.action).toBe('clear');
    expect(parseSlash('/effort high', 'codex')).toEqual({ kind: 'unknown', name: 'effort' });
    const memories = parseSlash('/memories', 'codex');
    expect(memories.kind === 'command' && memories.command.action).toBe('memory');
  });

  it('los alias funcionan: /reset y /cost en Claude Code', () => {
    const reset = parseSlash('/reset', 'claude');
    expect(reset.kind === 'command' && reset.command.action).toBe('clear');
    const cost = parseSlash('/COST', 'claude');
    expect(cost.kind === 'command' && cost.command.action).toBe('usage');
  });

  it('una ruta o un texto normal no son comandos', () => {
    expect(parseSlash('/src/app.ts no compila', 'claude')).toEqual({ kind: 'none' });
    expect(parseSlash('limpia el /clear', 'claude')).toEqual({ kind: 'none' });
    expect(parseSlash('/', 'claude')).toEqual({ kind: 'none' });
  });

  it('un comando que no existe se dice, no se manda al modelo', () => {
    expect(parseSlash('/login', 'claude')).toEqual({ kind: 'unknown', name: 'login' });
  });
});

describe('matchingCommands', () => {
  const visible = SLASH_COMMANDS.claude.filter((c) => !c.alias);

  it('con «/» sola salen todos; con letras, los que empiezan así', () => {
    expect(matchingCommands('/', visible)).toHaveLength(visible.length);
    expect(matchingCommands('/c', visible).map((c) => c.name)).toEqual([
      'clear',
      'compact',
      'context',
    ]);
  });

  it('al escribir un espacio o sin barra delante, la lista se va', () => {
    expect(matchingCommands('/model ', visible)).toEqual([]);
    expect(matchingCommands('hola /c', visible)).toEqual([]);
  });

  it('los alias no salen en la lista', () => {
    expect(matchingCommands('/re', visible).map((c) => c.name)).toEqual(['resume']);
  });
});

describe('parseEffort y pickModel', () => {
  it('acepta el esfuerzo en inglés o en castellano', () => {
    expect(parseEffort('HIGH')).toBe('alta');
    expect(parseEffort('media')).toBe('media');
    expect(parseEffort('bajo')).toBe('baja');
    expect(parseEffort('max')).toBeNull();
  });

  const options = [
    { value: 'opus', label: 'Opus' },
    { value: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' },
  ];

  it('elige el modelo por su nombre o su etiqueta, y el esfuerzo si va detrás', () => {
    expect(pickModel('Opus', options)).toEqual({
      model: 'opus',
      effort: null,
      unknownEffort: null,
    });
    expect(pickModel('gpt-6.2-sol high', options)).toEqual({
      model: 'gpt-6.2-sol',
      effort: 'alta',
      unknownEffort: null,
    });
  });

  it('un modelo fuera de la lista o un esfuerzo raro no valen', () => {
    expect(pickModel('gpt-1', options).model).toBeNull();
    expect(pickModel('opus turbo', options).unknownEffort).toBe('turbo');
  });
});
