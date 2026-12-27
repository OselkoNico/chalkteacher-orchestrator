import { readdir, readFile, readlink } from 'node:fs/promises';
import type { Listener } from './ports';

/**
 * Los puertos que escuchan unos procesos en Linux, leídos de /proc: siempre
 * está, mientras que `lsof` hay que instalarlo en muchas distribuciones.
 */

/** `/proc/net/tcp` y `tcp6`: de cada conexión que escucha (estado 0A), su inodo y su puerto. */
export function parseProcNet(text: string): Map<string, number> {
  const ports = new Map<string, number>();
  for (const line of text.split('\n').slice(1)) {
    const fields = line.trim().split(/\s+/);
    const port = parseInt(fields[1]?.split(':').at(-1) ?? '', 16);
    const inode = fields[9];
    if (fields[3] === '0A' && inode && port > 0) ports.set(inode, port);
  }
  return ports;
}

/** El padre, de `/proc/<pid>/stat`. El nombre va entre paréntesis y puede llevar de todo. */
export function parentFromStat(stat: string): number | null {
  const parent = Number(
    stat
      .slice(stat.lastIndexOf(')') + 1)
      .trim()
      .split(' ')[1],
  );
  return Number.isInteger(parent) ? parent : null;
}

const read = (path: string) => readFile(path, 'utf8').catch(() => '');

export async function procParents(): Promise<Map<number, number>> {
  const parents = new Map<number, number>();
  const pids = (await readdir('/proc').catch(() => [])).filter((name) => /^\d+$/.test(name));
  await Promise.all(
    pids.map(async (pid) => {
      const parent = parentFromStat(await read(`/proc/${pid}/stat`));
      if (parent !== null) parents.set(Number(pid), parent);
    }),
  );
  return parents;
}

export async function procListeners(pids: readonly number[]): Promise<Listener[]> {
  const ports = new Map([
    ...parseProcNet(await read('/proc/net/tcp')),
    ...parseProcNet(await read('/proc/net/tcp6')),
  ]);
  const found = new Map<string, Listener>();
  for (const pid of pids) {
    // Un proceso puede acabar mientras se mira: entonces no tiene nada abierto.
    const fds = await readdir(`/proc/${pid}/fd`).catch(() => []);
    for (const fd of fds) {
      const target = await readlink(`/proc/${pid}/fd/${fd}`).catch(() => '');
      const port = ports.get(/^socket:\[(\d+)\]$/.exec(target)?.[1] ?? '');
      if (port === undefined || found.has(`${pid}:${port}`)) continue;
      const command = (await read(`/proc/${pid}/comm`)).trim().slice(0, 80);
      found.set(`${pid}:${port}`, { pid, command, port });
    }
  }
  return [...found.values()].sort((a, b) => a.port - b.port);
}
