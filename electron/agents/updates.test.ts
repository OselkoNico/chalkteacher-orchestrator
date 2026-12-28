import { describe, expect, it } from 'vitest';
import { isNewer } from '../../src/core/system';
import { updatePlan } from './updates';

describe('actualizar los CLI', () => {
  it('Claude Code se actualiza solo, como lo hayas instalado', () => {
    expect(
      updatePlan('claude', '/Users/o/.local/bin/claude', '/Users/o/.local/share/claude/x'),
    ).toEqual({
      command: '/Users/o/.local/bin/claude',
      args: ['update'],
    });
  });

  it('Codex, con el npm de su instalación de Node o con Homebrew', () => {
    const npm = updatePlan(
      'codex',
      '/Users/o/.nvm/versions/node/v24/bin/codex',
      '/Users/o/.nvm/versions/node/v24/lib/node_modules/@openai/codex/bin/codex.js',
    );
    expect(npm?.args).toEqual(['install', '--global', '@openai/codex@latest']);
    expect(npm?.command).toMatch(/npm$/);
    expect(
      updatePlan('codex', '/opt/homebrew/bin/codex', '/opt/homebrew/Caskroom/codex/0.1/codex'),
    ).toEqual({
      command: 'brew',
      args: ['upgrade', 'codex'],
    });
    expect(
      updatePlan(
        'codex',
        'C:\\Users\\o\\AppData\\Roaming\\npm\\codex.cmd',
        'C:\\Users\\o\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.js',
      )?.args,
    ).toEqual(['install', '--global', '@openai/codex@latest']);
    // Un binario suelto: la app no sabe cómo se instaló.
    expect(updatePlan('codex', '/usr/local/bin/codex', '/usr/local/bin/codex')).toBeNull();
  });

  it('compara versiones por números', () => {
    expect(isNewer('0.177.10', '0.177.4')).toBe(true);
    expect(isNewer('2.1.347', '2.1.347')).toBe(false);
    expect(isNewer('1.9.0', '2.0.0')).toBe(false);
    expect(isNewer(null, '1.0.0')).toBe(false);
  });
});
