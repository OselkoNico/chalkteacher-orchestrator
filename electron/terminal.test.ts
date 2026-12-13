import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createTerminals } from './terminal';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('terminales de los alumnos', () => {
  it('abre una shell real en la carpeta y la repinta al volver', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'chalk-term-'));
    dirs.push(dir);
    let seen = '';
    const terminals = createTerminals({
      onData: (_id, data) => (seen += data),
      onExit: () => undefined,
      shell: '/bin/sh',
    });
    expect(terminals.open('zorro', dir, 80, 24).replay).toBe('');
    terminals.write('zorro', 'echo "hola-$((20+22))"\n');
    await expect.poll(() => seen, { timeout: 5000 }).toContain('hola-42');
    // Volver a abrirla en la misma carpeta no lanza otra shell: devuelve lo que mostraba.
    expect(terminals.open('zorro', dir, 100, 30).replay).toContain('hola-42');
    terminals.closeAll();
  });

  it('no abre una carpeta que ya no existe', () => {
    const terminals = createTerminals({ onData: () => undefined, onExit: () => undefined });
    expect(() => terminals.open('zorro', '/no/existe/nunca', 80, 24)).toThrow(/ya no existe/);
  });
});
