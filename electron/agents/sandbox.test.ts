import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sandboxState } from './sandbox';

const linux = (programs: string[], run = () => Promise.resolve()) =>
  sandboxState({
    platform: 'linux',
    path: join('/usr', 'bin'),
    exists: (path) => programs.some((name) => path === join('/usr', 'bin', name)),
    run,
  });

describe('sandbox de los alumnos Claude', () => {
  it('en el Mac no hay nada que instalar', async () => {
    expect(await sandboxState({ platform: 'darwin', path: '' })).toBe('ok');
  });

  it('en Windows solo Codex, y su sandbox hay que prepararlo una vez', async () => {
    const windows = (ready: boolean) =>
      sandboxState({ platform: 'win32', codexReady: () => ready });
    expect(await windows(true)).toBe('windows');
    expect(await windows(false)).toBe('windows-setup');
  });

  it('en Linux dice si faltan los programas o si el sistema no deja arrancarlo', async () => {
    expect(await linux([])).toBe('missing');
    expect(await linux(['bwrap'])).toBe('missing');
    expect(await linux(['bwrap', 'socat'])).toBe('ok');
    const denied = () => Promise.reject(new Error('setting up uid map: Permission denied'));
    expect(await linux(['bwrap', 'socat'], denied)).toBe('blocked');
  });
});
