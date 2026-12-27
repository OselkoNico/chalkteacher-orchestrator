import { run } from './command';
import type { OpenPort } from '../src/core/system';
import { winListeners } from './winPorts';
import { procListeners, procParents } from './procPorts';

/**
 * Los puertos que escuchan los programas de los alumnos y de tu terminal. Se
 * pregunta al sistema (lsof y ps; /proc en Linux; netstat y PowerShell en Windows; sin red ni modelos) y cada puerto se
 * atribuye a quien lo abrió subiendo por los procesos padre.
 */

export interface Listener {
  pid: number;
  command: string;
  port: number;
}

/** La salida de `lsof -nP -iTCP -sTCP:LISTEN -FpcPn`: un campo por línea. */
export function parseLsof(out: string): Listener[] {
  const found = new Map<string, Listener>();
  let pid = 0;
  let command = '';
  for (const line of out.split('\n')) {
    const field = line[0];
    const value = line.slice(1);
    if (field === 'p') pid = Number(value);
    else if (field === 'c') command = value.slice(0, 80);
    else if (field === 'n') {
      // «*:5173», «127.0.0.1:3000», «[::1]:8080»
      const port = Number(/:(\d+)$/.exec(value)?.[1]);
      if (pid > 0 && port > 0 && port <= 65_535) {
        // El mismo programa suele escuchar en IPv4 e IPv6: un puerto, una fila.
        found.set(`${pid}:${port}`, { pid, command, port });
      }
    }
  }
  return [...found.values()].sort((a, b) => a.port - b.port);
}

/** La salida de `ps -axo pid=,ppid=`: de cada proceso, su padre. */
export function parsePs(out: string): Map<number, number> {
  const parents = new Map<number, number>();
  for (const line of out.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
    if (match) parents.set(Number(match[1]), Number(match[2]));
  }
  return parents;
}

/**
 * De quién es un proceso: sube por sus padres hasta dar con uno de los
 * procesos raíz que conoce la app (el CLI de una tarea, tu terminal).
 */
export function ownerOf<T>(
  pid: number,
  parents: ReadonlyMap<number, number>,
  roots: ReadonlyMap<number, T>,
): T | undefined {
  let current: number | undefined = pid;
  for (let depth = 0; current && current > 1 && depth < 64; depth++) {
    const owner = roots.get(current);
    if (owner !== undefined) return owner;
    current = parents.get(current);
  }
  return undefined;
}

/**
 * Los puertos abiertos por los procesos de la app. `roots`: pid de cada CLI
 * de alumno (con su tarea) y de tu terminal (con null).
 */
export async function openPorts(roots: ReadonlyMap<number, string | null>): Promise<OpenPort[]> {
  if (roots.size === 0) return [];
  if (process.platform === 'win32') {
    const found = await winListeners([...roots.keys()]).catch(() => null);
    return found ? attribute(found.listeners, found.parents, roots) : [];
  }
  let listeners: Listener[];
  let parents: Map<number, number>;
  if (process.platform === 'linux') {
    parents = await procParents();
    const ours = [...parents.keys()].filter((pid) => ownerOf(pid, parents, roots) !== undefined);
    return attribute(await procListeners(ours), parents, roots);
  }
  try {
    const [lsof, ps] = await Promise.all([
      run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-FpcPn'], { timeout: 5000 }),
      run('ps', ['-axo', 'pid=,ppid='], { timeout: 5000, maxBuffer: 10 * 1024 * 1024 }),
    ]);
    listeners = parseLsof(lsof.stdout);
    parents = parsePs(ps.stdout);
  } catch (error) {
    // lsof sale con 1 si no hay ningún puerto escuchando.
    const stdout = (error as { stdout?: string }).stdout;
    if (typeof stdout !== 'string') return [];
    listeners = parseLsof(stdout);
    parents = parsePs(
      (await run('ps', ['-axo', 'pid=,ppid='], { timeout: 5000 }).catch(() => ({ stdout: '' })))
        .stdout,
    );
  }
  return attribute(listeners, parents, roots);
}

/** Cada puerto, con quien lo abrió; los de otros programas no se cuentan. */
function attribute(
  listeners: readonly Listener[],
  parents: ReadonlyMap<number, number>,
  roots: ReadonlyMap<number, string | null>,
): OpenPort[] {
  const ports: OpenPort[] = [];
  for (const listener of listeners) {
    const owner = ownerOf(listener.pid, parents, roots);
    if (owner !== undefined) ports.push({ ...listener, taskId: owner });
  }
  return ports;
}
