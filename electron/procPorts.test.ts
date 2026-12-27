import { expect, it } from 'vitest';
import { parentFromStat, parseProcNet } from './procPorts';

it('de /proc/net/tcp saca solo lo que escucha', () => {
  const text = [
    '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
    '   0: 0100007F:1435 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 4242 1',
    '   1: 0100007F:1435 0100007F:C350 01 00000000:00000000 00:00000000 00000000  1000        0 4343 1',
    '',
  ].join('\n');
  expect([...parseProcNet(text)]).toEqual([['4242', 5173]]);
});

it('lee el padre aunque el nombre del programa lleve paréntesis y espacios', () => {
  expect(parentFromStat('501 (raro) S 9 (x)) S 450 501 501 0')).toBe(450);
  expect(parentFromStat('')).toBeNull();
});
