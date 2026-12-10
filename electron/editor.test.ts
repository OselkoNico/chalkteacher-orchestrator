import { describe, expect, it } from 'vitest';
import { isMedia, openInCodeEditor } from './editor';

describe('abrir en el editor de código', () => {
  it('en el Mac prueba Zed primero, luego VS Code, y sigue con el siguiente si no está', async () => {
    const calls: string[][] = [];
    const used = await openInCodeEditor('/repo/src/a.ts', 'darwin', (command, args) => {
      calls.push([command, ...args]);
      return args[1] === 'Cursor' ? Promise.resolve() : Promise.reject(new Error('no está'));
    });
    expect(used).toBe('Cursor');
    expect(calls).toEqual([
      ['open', '-a', 'Zed', '/repo/src/a.ts'],
      ['open', '-a', 'Visual Studio Code', '/repo/src/a.ts'],
      ['open', '-a', 'Cursor', '/repo/src/a.ts'],
    ]);
  });

  it('sin editores de código, el editor de texto del Mac', async () => {
    const used = await openInCodeEditor('/repo/a.sh', 'darwin', (_command, args) =>
      args[0] === '-t' ? Promise.resolve() : Promise.reject(new Error('no')),
    );
    expect(used).toBe('tu editor de texto');
  });

  it('las imágenes y los PDF van con su programa de siempre', () => {
    expect(isMedia('logo.PNG')).toBe(true);
    expect(isMedia('informe.pdf')).toBe(true);
    expect(isMedia('src/main.ts')).toBe(false);
    expect(isMedia('script.sh')).toBe(false);
  });
});
