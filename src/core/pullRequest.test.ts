import { describe, expect, it } from 'vitest';
import { stringsFor } from '../i18n';
import { PREVIEW_MAX, prBody, prPreview } from './pullRequest';
import type { Checkpoint } from './review';

const es = stringsFor('es').pullRequest;
const en = stringsFor('en').pullRequest;

const task = {
  id: 'T4',
  summary: 'He cambiado el saludo.' as string | null,
  checks: [{ command: 'npm test', runs: 1, ok: true as boolean | null }],
  changes: [{ path: 'src/saludo.ts', added: 3, removed: 1 }],
  checkpoints: [] as Checkpoint[],
  restoredTo: null as string | null,
};

const point = (id: string, tree: string, kind: Checkpoint['kind']): Checkpoint => ({
  sha: id.repeat(40),
  tree: tree.repeat(40),
  at: 1,
  kind,
  added: 1,
  removed: 0,
  files: 1,
});

describe('la descripción de la PR', () => {
  it('lleva el resumen del alumno, sus pruebas y la tarea', () => {
    expect(prBody(task, es)).toBe(
      [
        '## Resumen',
        '',
        'He cambiado el saludo.',
        '',
        '## Pruebas',
        '',
        '- ✅ `npm test`: bien',
        '',
        'Registradas por Chalkteacher a partir de lo que ejecutó el alumno.',
        '',
        '---',
        '',
        'Chalkteacher · T4',
      ].join('\n'),
    );
  });

  it('no da por buena una prueba que falló o de la que no se sabe el resultado', () => {
    const body = prBody(
      {
        ...task,
        checks: [
          { command: 'npm test', runs: 3, ok: false },
          { command: 'pytest', runs: 1, ok: null },
        ],
      },
      en,
    );
    expect(body).toContain('- ❌ `npm test`: failed (3 runs, the last one counts)');
    expect(body).toContain('- ❔ `pytest`: result unknown');
    expect(body).not.toContain('✅');
  });

  it('dice claramente que no hubo pruebas', () => {
    expect(prBody({ ...task, checks: [] }, en)).toContain("The student didn't run any tests.");
  });

  it('sin resumen, enseña los archivos cambiados', () => {
    const body = prBody({ ...task, summary: null }, en);
    expect(body).toContain('The student left no summary of this version.');
    expect(body).toContain('- `src/saludo.ts` (+3 −1)');
  });

  it('tras volver a un punto anterior no cuenta lo de otra versión', () => {
    const checkpoints = [point('a', '1', 'entrega'), point('b', '2', 'entrega')];
    const back = prBody({ ...task, checkpoints, restoredTo: 'a'.repeat(40) }, es);
    expect(back).not.toContain('He cambiado el saludo.');
    expect(back).not.toContain('npm test');
    expect(back).toContain('No hay pruebas registradas de esta versión.');
    // Deshacer y rehacer deja la carpeta como en la última entrega: vuelve a valer.
    const redone = [...checkpoints, point('c', '2', 'antes_de_volver')];
    expect(prBody({ ...task, checkpoints: redone, restoredTo: 'c'.repeat(40) }, es)).toContain(
      'He cambiado el saludo.',
    );
  });

  it('no avisa a nadie ni deja enlaces rotos, y respeta el código', () => {
    const summary =
      'Gracias a @octocat. Y @types/node en [src/a.ts:3](src/a.ts:3), ver [la guía](https://example.com/@x). `@media` a@b.com';
    expect(prBody({ ...task, summary }, es)).toContain(
      'Gracias a `@octocat`. Y `@types/node` en `src/a.ts:3`, ver [la guía](https://example.com/@x). `@media` a@b.com',
    );
  });

  it('un bloque de código sin cerrar no se come las pruebas', () => {
    expect(prBody({ ...task, summary: 'Mira:\n```ts\n@Input() x' }, es)).toContain(
      '```ts\n@Input() x\n```\n\n## Pruebas',
    );
  });

  it('quita las carpetas de este equipo', () => {
    const summary = 'En /Users/ana/web/src/a.ts y /Users/ana/notas.';
    expect(
      prBody({ ...task, summary }, es, [
        ['/Users/ana/web/', ''],
        ['/Users/ana', '~'],
      ]),
    ).toContain('En src/a.ts y ~/notas.');
  });

  it('el diálogo enseña el principio y dice cuánto falta', () => {
    expect(prPreview('corto', es)).toBe('corto');
    expect(prPreview('x'.repeat(PREVIEW_MAX + 50), es)).toContain('(50 caracteres más)');
  });
});
