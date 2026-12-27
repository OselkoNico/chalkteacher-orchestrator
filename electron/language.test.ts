import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cloneError } from './github';
import { animalText, loadLanguage, setLanguage, texts } from './language';

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'chalk-idioma-'));
  file = join(dir, 'idioma');
});
afterEach(() => {
  setLanguage('es');
  rmSync(dir, { recursive: true, force: true });
});

describe('idioma del proceso principal', () => {
  it('sin nada guardado, o con algo que no vale, habla castellano', () => {
    loadLanguage(file);
    expect(texts().cancel).toBe('Cancelar');
    setLanguage('en');
    writeFileSync(file, 'klingon');
    loadLanguage(file);
    expect(texts().cancel).toBe('Cancelar');
  });

  it('recuerda el que eligió la ventana', () => {
    setLanguage('en', file);
    expect(readFileSync(file, 'utf8')).toBe('en');
    setLanguage('es');
    loadLanguage(file);
    expect(texts().retire.message(animalText('buho'), 'web')).toBe(
      'Retire Teacher Owl from “web”?',
    );
  });

  it('los errores salen en el idioma del momento, no en el del arranque', () => {
    expect(cloneError('Could not resolve host: github.com')).toContain('No hay conexión');
    setLanguage('en');
    expect(cloneError('Could not resolve host: github.com')).toBe("Can't reach GitHub right now.");
  });
});
