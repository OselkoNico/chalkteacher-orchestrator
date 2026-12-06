import { describe, expect, it } from 'vitest';
import { linkLabel, parseInline, parseMarkdown } from './markdown';

describe('markdown de los informes', () => {
  it('entiende títulos, párrafos, listas, tablas y código', () => {
    const blocks = parseMarkdown(
      [
        '## T8 · Revisión',
        '',
        'Revisé el código.',
        'Sigue en la misma línea.',
        '',
        '| Prioridad | Cambio |',
        '|---|---|',
        '| Alta | Valida `a|b` |',
        '',
        '- uno',
        '- dos',
        '',
        '```',
        'npm test',
        '```',
      ].join('\n'),
    );
    expect(blocks.map((b) => b.kind)).toEqual(['titulo', 'parrafo', 'tabla', 'lista', 'codigo']);
    expect(blocks[1]).toEqual({
      kind: 'parrafo',
      children: [{ kind: 'texto', text: 'Revisé el código. Sigue en la misma línea.' }],
    });
    const table = blocks[2];
    if (table?.kind !== 'tabla') throw new Error('Falta la tabla');
    expect(table.rows[0]?.[1]).toEqual([
      { kind: 'texto', text: 'Valida ' },
      { kind: 'codigo', text: 'a|b' },
    ]);
  });

  it('negrita, cursiva y enlaces con ruta entre ángulos', () => {
    expect(parseInline('**Ojo** con *esto* y [Registro](</w/routes/auth.js:35>)')).toEqual([
      { kind: 'negrita', children: [{ kind: 'texto', text: 'Ojo' }] },
      { kind: 'texto', text: ' con ' },
      { kind: 'cursiva', children: [{ kind: 'texto', text: 'esto' }] },
      { kind: 'texto', text: ' y ' },
      {
        kind: 'enlace',
        children: [{ kind: 'texto', text: 'Registro' }],
        target: '/w/routes/auth.js:35',
      },
    ]);
  });

  it('los archivos se enseñan relativos al repositorio, sin la carpeta de la tarea', () => {
    expect(
      linkLabel(
        '/Users/o/Library/Application Support/chalkteacher-orchestrator/worktrees/d9af03d4375f/T8/Backend/app.js:23',
      ),
    ).toBe('Backend/app.js:23');
    expect(linkLabel('Backend/app.js')).toBe('Backend/app.js');
  });

  it('el HTML no se interpreta: se queda como texto', () => {
    expect(parseMarkdown('<img src=x onerror=alert(1)>')).toEqual([
      { kind: 'parrafo', children: [{ kind: 'texto', text: '<img src=x onerror=alert(1)>' }] },
    ]);
  });
});
