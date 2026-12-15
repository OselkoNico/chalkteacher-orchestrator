import { createServer } from 'node:net';
import { describe, expect, it } from 'vitest';
import { openPorts, ownerOf, parseLsof, parsePs } from './ports';

describe('puertos abiertos', () => {
  it('lee la salida de lsof: un puerto por programa aunque escuche en IPv4 e IPv6', () => {
    const out = [
      'p501',
      'cnode',
      'f23',
      'n*:5173',
      'f24',
      'n[::1]:5173',
      'p77',
      'cpython3',
      'n127.0.0.1:8000',
      '',
    ].join('\n');
    expect(parseLsof(out)).toEqual(
      [
        { pid: 501, command: 'node', port: 5173 },
        { pid: 77, command: 'python3', port: 8000 },
      ].sort((a, b) => a.port - b.port),
    );
  });

  it('atribuye cada proceso a quien lo lanzó, subiendo por sus padres', () => {
    const parents = parsePs('  1     0\n 400     1\n 450   400\n 501   450\n 900     1\n');
    const roots = new Map<number, string | null>([
      [400, 'T3'],
      [900, null],
    ]);
    expect(ownerOf(501, parents, roots)).toBe('T3');
    expect(ownerOf(900, parents, roots)).toBeNull();
    expect(ownerOf(1, parents, roots)).toBeUndefined();
    expect(ownerOf(12345, parents, roots)).toBeUndefined();
  });

  it.skipIf(process.platform === 'win32')('encuentra de verdad un servidor de la app', async () => {
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    try {
      const found = await openPorts(new Map([[process.pid, 'T9']]));
      expect(found).toContainEqual(
        expect.objectContaining({ port, pid: process.pid, taskId: 'T9' }),
      );
      // Lo que no cuelga de la app no sale.
      expect(await openPorts(new Map([[999_999, 'T1']]))).toEqual([]);
    } finally {
      server.close();
    }
  });
});
