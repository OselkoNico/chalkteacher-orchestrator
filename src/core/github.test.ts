import { describe, expect, it } from 'vitest';
import { parseGithubSource } from './github';

describe('conectar un repositorio de GitHub', () => {
  it('acepta dueño/nombre, https y SSH (también con alias)', () => {
    expect(parseGithubSource('OselkoNico/chalkteacher-orchestrator')).toEqual({
      owner: 'OselkoNico',
      name: 'chalkteacher-orchestrator',
      url: 'https://github.com/OselkoNico/chalkteacher-orchestrator.git',
    });
    expect(parseGithubSource('https://github.com/acme/app.git')?.url).toBe(
      'https://github.com/acme/app.git',
    );
    expect(parseGithubSource('https://github.com/acme/app/tree/main/src')?.name).toBe('app');
    expect(parseGithubSource('github.com/acme/app')?.owner).toBe('acme');
    expect(parseGithubSource('git@github.com:acme/app.git')?.url).toBe(
      'git@github.com:acme/app.git',
    );
    expect(parseGithubSource('git@github.com-personal:acme/app.git')?.url).toBe(
      'git@github.com-personal:acme/app.git',
    );
  });

  it('rechaza lo que no es GitHub o podría tomarse por una opción de git', () => {
    for (const bad of [
      '',
      'app',
      '--upload-pack=evil/x',
      '-x/y',
      'https://gitlab.com/acme/app',
      'git@evil.com:acme/app.git',
      'acme/..',
      'acme/app; rm -rf ~',
      'ext::sh -c touch% /tmp/pwned',
      'file:///etc/passwd',
    ]) {
      expect(parseGithubSource(bad), bad).toBeNull();
    }
  });
});
