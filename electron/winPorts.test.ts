import { describe, expect, it } from 'vitest';
import { parseNetstat, parseProcesses, winParents } from './winPorts';

describe('puertos en Windows', () => {
  it('saca de netstat los que escuchan, en cualquier idioma y sin repetir', () => {
    const out = [
      'Conexiones activas',
      '',
      '  Proto  Dirección local        Dirección remota       Estado           PID',
      '  TCP    0.0.0.0:5173           0.0.0.0:0              LISTENING       4120',
      '  TCP    [::]:5173              [::]:0                 LISTENING       4120',
      '  TCP    127.0.0.1:3000         0.0.0.0:0              ESCUCHANDO      88',
      '  TCP    127.0.0.1:3000         127.0.0.1:50512        ESTABLISHED     88',
      '  UDP    0.0.0.0:5353           *:*                                    900',
    ].join('\r\n');
    expect(parseNetstat(out)).toEqual([
      { pid: 88, port: 3000 },
      { pid: 4120, port: 5173 },
    ]);
  });

  it('un padre más nuevo que su hijo no es su padre: es otro programa con su número', () => {
    const processes = parseProcesses(
      ['10\t1\t500\tpowershell.exe', '20\t10\t600\tnode.exe', '30\t10\t400\tviejo.exe'].join(
        '\r\n',
      ),
    );
    expect(processes.get(20)?.name).toBe('node');
    expect([...winParents(processes)]).toEqual([[20, 10]]);
  });
});
