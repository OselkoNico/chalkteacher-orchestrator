import { describe, expect, it } from 'vitest';
import {
  claudeModelFromSettings,
  claudeModelsFromConfig,
  codexModelFromToml,
  codexModelsFromCache,
} from './cli';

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

describe('modelos del profesor', () => {
  it('Codex: los que enseña su selector, en su orden', () => {
    const cache = JSON.stringify({
      models: [
        { slug: 'b', display_name: 'B', visibility: 'list', priority: 2 },
        { slug: 'oculto', display_name: 'X', visibility: 'hide', priority: 0 },
        { slug: 'a', display_name: 'A', visibility: 'list', priority: 1 },
        { slug: 'mal; rm', display_name: 'Z', visibility: 'list', priority: 3 },
      ],
    });
    expect(codexModelsFromCache(cache)).toEqual([
      { value: 'a', label: 'A' },
      { value: 'b', label: 'B' },
    ]);
    expect(codexModelsFromCache('no es json')).toEqual([]);
  });

  it('Claude: sus alias y los extra de tu cuenta', () => {
    const config = JSON.stringify({
      oauthAccount: { secreto: 'no se lee' },
      additionalModelOptionsCache: [{ value: 'claude-fable-5-2[1m]', label: 'Fable' }],
    });
    const models = claudeModelsFromConfig(config);
    const aliases = ['opus', 'sonnet', 'haiku', 'opus[1m]', 'sonnet[1m]'];
    expect(models.map((m) => m.value)).toEqual([...aliases, 'claude-fable-5-2[1m]']);
    expect(JSON.stringify(models)).not.toContain('secreto');
    expect(claudeModelsFromConfig(null).map((m) => m.value)).toEqual(aliases);
  });
});
