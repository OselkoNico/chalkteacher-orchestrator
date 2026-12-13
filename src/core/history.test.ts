import { describe, expect, it } from 'vitest';
import { MAX_SESSION_LINES, sessionTitle, summarize, toSession } from './history';

describe('historial de conversaciones', () => {
  it('sin nada dicho por ti no hay nada que guardar', () => {
    expect(toSession('a', [{ from: 'profesor', text: '¡Hola!', at: 1 }])).toBeNull();
  });

  it('guarda la charla sin las tarjetas de avisos y se titula con tu primera frase', () => {
    const session = toSession('a', [
      { from: 'profesor', text: '¡Hola!', at: 1 },
      { from: 'avisos', text: '', at: 2 },
      { from: 'tu', text: '  Arregla\n el login ', at: 3 },
      { from: 'profesor', text: '**Vale**', at: 4, markdown: true, meta: 'opus · 1 mil tokens' },
    ]);
    expect(session).toEqual({
      id: 'a',
      title: 'Arregla el login',
      startedAt: 1,
      updatedAt: 4,
      lines: [
        { from: 'profesor', text: '¡Hola!', at: 1 },
        { from: 'tu', text: '  Arregla\n el login ', at: 3 },
        { from: 'profesor', text: '**Vale**', at: 4, markdown: true, meta: 'opus · 1 mil tokens' },
      ],
    });
    if (!session) throw new Error('sin sesión');
    expect(summarize(session)).toMatchObject({ id: 'a', count: 3 });
  });

  it('recorta los títulos largos y los mensajes de más', () => {
    expect(sessionTitle('x'.repeat(200))).toBe(`${'x'.repeat(80)}…`);
    const many = Array.from({ length: MAX_SESSION_LINES + 10 }, (_, i) => ({
      from: 'tu',
      text: `m${i}`,
      at: i,
    }));
    expect(toSession('a', many)?.lines).toHaveLength(MAX_SESSION_LINES);
  });
});
