import { describe, expect, it } from 'vitest';
import { claudeModelFromSettings, codexModelFromToml } from './cli';

describe('modelo configurado en cada CLI', () => {
  it('Codex: la clave model de arriba del config.toml, no la de un perfil', () => {
    expect(codexModelFromToml('model = "gpt-6.2-sol"\nmodel_reasoning_effort = "medium"\n')).toBe(
      'gpt-6.2-sol',
    );
    expect(codexModelFromToml('[profiles.rapido]\nmodel = "otro"\n')).toBeNull();
    expect(codexModelFromToml('model = "x; rm -rf /"')).toBeNull();
  });

  it('Claude Code: la clave model de settings.json, si la hay', () => {
    expect(claudeModelFromSettings('{"model":"opus"}')).toBe('opus');
    expect(claudeModelFromSettings('{"theme":"dark"}')).toBeNull();
    expect(claudeModelFromSettings('no es json')).toBeNull();
  });
});

describe('abrir un archivo del informe', () => {
  it('solo dentro del repositorio, sin el «:línea» del CLI', async () => {
    const { insideRepo } = await import('./git');
    expect(insideRepo('/r/app', 'Backend/app.js:23')).toBe('/r/app/Backend/app.js');
    expect(insideRepo('/r/app', 'Backend/app.js:23:4')).toBe('/r/app/Backend/app.js');
    expect(insideRepo('/r/app', '../secreto.txt')).toBeNull();
    expect(insideRepo('/r/app', '/etc/passwd')).toBeNull();
    expect(insideRepo('/r/app', '')).toBeNull();
  });
});
