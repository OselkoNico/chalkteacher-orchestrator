import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cloneError, cloneRepo, githubAccount } from './github';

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

describe('tu cuenta de GitHub vía gh', () => {
  it('con sesión, tu login y tus repos válidos', async () => {
    const account = await githubAccount((args) =>
      Promise.resolve(
        args[1] === 'user'
          ? 'OselkoNico\n'
          : JSON.stringify([
              { full_name: 'OselkoNico/app', private: true, description: 'x', updated_at: 'y' },
              { full_name: '--evil', private: false, description: null, updated_at: 'y' },
            ]),
      ),
    );
    expect(account).toEqual({
      connected: true,
      login: 'OselkoNico',
      repos: [{ fullName: 'OselkoNico/app', private: true, description: 'x', updatedAt: 'y' }],
    });
  });

  it('sin gh o sin sesión, lo dice', async () => {
    const missing = Object.assign(new Error('no gh'), { code: 'ENOENT' });
    expect(await githubAccount(() => Promise.reject(missing))).toEqual({
      connected: false,
      reason: 'sin-gh',
    });
    expect(await githubAccount(() => Promise.reject(new Error('401')))).toEqual({
      connected: false,
      reason: 'sin-sesion',
    });
  });
});
