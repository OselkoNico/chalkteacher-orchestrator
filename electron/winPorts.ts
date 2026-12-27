import { run } from './command';
import type { Listener } from './ports';

/**
 * Los puertos que escuchan los programas en Windows: `netstat` dice qué proceso
 * escucha en cada uno, y PowerShell, cómo se llama y quién lo lanzó.
 */

export interface WinProcess {
  pid: number;
  parent: number;
  name: string;
  /** Cuándo empezó, en ticks: un pid se reutiliza, y un padre nunca es más nuevo que su hijo. */
  started: number;
}

/** `netstat -ano`: lo que escucha es lo que no tiene nadie al otro lado, en cualquier idioma. */
export function parseNetstat(out: string): { pid: number; port: number }[] {
  const found = new Map<string, { pid: number; port: number }>();
  for (const line of out.split(/\r?\n/)) {
    const match = /^\s*TCP\s+\S+:(\d+)\s+(?:0\.0\.0\.0|\[::\]|\*):0\s+(?:\S.*\s)?(\d+)\s*$/.exec(
      line,
    );
    if (!match) continue;
    const port = Number(match[1]);
    const pid = Number(match[2]);
    if (pid > 0 && port > 0) found.set(`${pid}:${port}`, { pid, port });
  }
  return [...found.values()].sort((a, b) => a.port - b.port);
}

/** Una línea por proceso: pid, padre, inicio y nombre, separados por tabuladores. */
export function parseProcesses(out: string): Map<number, WinProcess> {
  const processes = new Map<number, WinProcess>();
  for (const line of out.split(/\r?\n/)) {
    const [pid, parent, started, name] = line.split('\t');
    if (!/^\d+$/.test(pid ?? '') || !/^\d+$/.test(parent ?? '')) continue;
    processes.set(Number(pid), {
      pid: Number(pid),
      parent: Number(parent),
      started: Number(started) || 0,
      name: (name ?? '').replace(/\.exe$/i, '').slice(0, 80),
    });
  }
  return processes;
}

/** El padre de cada proceso, sin los que ya murieron y cuyo pid es ahora de otro. */
export function winParents(processes: ReadonlyMap<number, WinProcess>): Map<number, number> {
  const parents = new Map<number, number>();
  for (const { pid, parent, started } of processes.values()) {
    const above = processes.get(parent);
    if (above && above.started <= started) parents.set(pid, parent);
  }
  return parents;
}

const PROCESSES = [
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8;',
  'Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,Name |',
  'ForEach-Object { "$($_.ProcessId)`t$($_.ParentProcessId)`t$($_.CreationDate.Ticks)`t$($_.Name)" }',
].join(' ');

const OPTIONS = { timeout: 15_000, maxBuffer: 10 * 1024 * 1024 };

async function processes(): Promise<Map<number, WinProcess>> {
  const args = ['-NoProfile', '-NonInteractive', '-Command', PROCESSES];
  return parseProcesses((await run('powershell.exe', args, OPTIONS)).stdout);
}

/**
 * Los puertos se miran cada pocos segundos y arrancar PowerShell cuesta: la lista
 * de procesos solo se pide otra vez si cambia quién escucha o de quién se busca.
 */
let last: { key: string; processes: Map<number, WinProcess> } | null = null;

export async function winListeners(
  roots: readonly number[],
): Promise<{ listeners: Listener[]; parents: Map<number, number> }> {
  const listening = parseNetstat((await run('netstat.exe', ['-ano'], OPTIONS)).stdout);
  const key = JSON.stringify([listening, roots]);
  if (last?.key !== key) last = { key, processes: await processes() };
  const known = last.processes;
  return {
    listeners: listening.map(({ pid, port }) => ({
      pid,
      port,
      command: known.get(pid)?.name ?? '',
    })),
    parents: winParents(known),
  };
}
