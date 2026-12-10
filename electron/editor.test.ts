import { describe, expect, it } from 'vitest';
import { detectEditors, editorPlan, isMedia, openInEditor, TEXT_EDITOR } from './editor';

describe('elegir el editor de código', () => {
  it('en el Mac detecta las apps de /Applications y ~/Applications, y el editor de texto al final', () => {
    const apps = new Set(['/Applications/Visual Studio Code.app', '/Users/o/Applications/Zed.app']);
    const found = detectEditors({
      platform: 'darwin',
      home: '/Users/o',
      exists: (path) => apps.has(path),
    });
    expect(found).toEqual(['Zed', 'Visual Studio Code', TEXT_EDITOR]);
  });

  it('en Linux busca los comandos en el PATH, sin repetir', () => {
    const bins = new Set(['/usr/bin/code', '/opt/bin/idea']);
    const found = detectEditors({
      platform: 'linux',
      path: '/usr/bin:/opt/bin',
      exists: (path) => bins.has(path),
    });
    expect(found).toEqual(['Visual Studio Code', 'IntelliJ IDEA']);
  });

  it('la primera vez pregunta; luego abre siempre el elegido; si lo desinstalas, vuelve a preguntar', () => {
    const installed = ['Zed', 'Visual Studio Code', TEXT_EDITOR];
    expect(editorPlan(null, installed)).toEqual({ ask: installed });
    expect(editorPlan('Visual Studio Code', installed)).toEqual({ open: 'Visual Studio Code' });
    expect(editorPlan('Cursor', installed)).toEqual({ ask: installed });
    expect(editorPlan(null, [])).toBeNull();
  });

  it('abre con el editor elegido sin shell y nunca con uno desconocido', async () => {
    const calls: string[][] = [];
    const run = (command: string, args: string[]) => {
      calls.push([command, ...args]);
      return Promise.resolve();
    };
    expect(await openInEditor('/repo/a.ts', 'Zed', 'darwin', run)).toBe(true);
    expect(await openInEditor('/repo/a.ts', TEXT_EDITOR, 'darwin', run)).toBe(true);
    expect(await openInEditor('/repo/a.ts', 'Calculator', 'darwin', run)).toBe(false);
    expect(await openInEditor('a.ts', 'Zed', 'darwin', run)).toBe(false);
    expect(await openInEditor('/repo/a.ts', 'Visual Studio Code', 'linux', run)).toBe(true);
    expect(calls).toEqual([
      ['open', '-a', 'Zed', '/repo/a.ts'],
      ['open', '-t', '/repo/a.ts'],
      ['code', '/repo/a.ts'],
    ]);
  });

  it('si el editor falla al abrir, lo dice', async () => {
    const fails = () => Promise.reject(new Error('no está'));
    expect(await openInEditor('/repo/a.ts', 'Zed', 'darwin', fails)).toBe(false);
  });

  it('las imágenes y los PDF van con su programa de siempre', () => {
    expect(isMedia('logo.PNG')).toBe(true);
    expect(isMedia('informe.pdf')).toBe(true);
    expect(isMedia('src/main.ts')).toBe(false);
    expect(isMedia('script.sh')).toBe(false);
  });
});
