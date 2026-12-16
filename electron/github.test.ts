import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cloneError, cloneRepo } from './github';

describe('clonar de GitHub', () => {
  it('no pisa una carpeta que ya existe', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'clonar-'));
    mkdirSync(join(parent, 'app'));
    const result = await cloneRepo(
      { owner: 'acme', name: 'app', url: 'https://github.com/acme/app.git' },
      parent,
    );
    expect(result.ok).toBe(false);
  });

  it('explica el fallo de git en una frase', () => {
    expect(cloneError('git@github.com: Permission denied (publickey).')).toContain('clave SSH');
    expect(cloneError('remote: Repository not found.')).toContain('No encuentro');
    expect(cloneError('fatal: unable to access: Could not resolve host: github.com')).toContain(
      'conexión',
    );
    expect(cloneError('')).toBe('No se pudo clonar el repositorio.');
  });
});
