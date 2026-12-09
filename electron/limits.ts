import { open, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  codexRateLimit,
  mergeLimits,
  NO_LIMITS,
  ProviderLimitsSchema,
  type LimitsSnapshot,
  type ProviderLimits,
} from '../src/core/limits';

/**
 * Los límites de 5 horas y semanales de cada IA, leídos de tu ordenador:
 * - Codex los apunta en sus sesiones guardadas (~/.codex/sessions), también
 *   las que abres tú en la terminal: se lee el final de las más recientes.
 * - Claude Code los manda en la salida de cada `claude -p` (alumnos y
 *   profesor): se apuntan al pasar y se guardan para la próxima vez.
 * Nada de esto llama a un modelo ni a ningún servidor.
 */

/** Lo que se lee del final de cada sesión de Codex: basta y sobra para su último token_count. */
const TAIL_BYTES = 256 * 1024;
/** Sesiones de Codex que se miran, de la más reciente hacia atrás. */
const MAX_FILES = 20;
/** Días de sesiones que se recorren buscando las más recientes. */
const MAX_DAYS = 14;

async function sortedDirs(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory() && /^\d{2,4}$/.test(e.name))
      .map((e) => e.name)
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

/** Las sesiones de Codex más recientes (por fecha de cambio), de los últimos días con sesiones. */
export async function recentCodexSessions(codexHome: string): Promise<string[]> {
  const root = join(codexHome, 'sessions');
  const days: string[] = [];
  for (const year of await sortedDirs(root)) {
    for (const month of await sortedDirs(join(root, year))) {
      for (const day of await sortedDirs(join(root, year, month))) {
        days.push(join(root, year, month, day));
        if (days.length >= MAX_DAYS) break;
      }
      if (days.length >= MAX_DAYS) break;
    }
    if (days.length >= MAX_DAYS) break;
  }
  const files: { path: string; mtime: number }[] = [];
  for (const day of days) {
    const names = await readdir(day).catch(() => [] as string[]);
    for (const name of names) {
      if (!/^rollout-.*\.jsonl$/.test(name)) continue;
      try {
        const info = await stat(join(day, name));
        files.push({ path: join(day, name), mtime: info.mtimeMs });
      } catch {
        // Se ha borrado mientras se miraba.
      }
    }
  }
  return files
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, MAX_FILES)
    .map((f) => f.path);
}

/** El final de un archivo, sin la primera línea (que puede llegar cortada). */
async function readTail(path: string): Promise<string> {
  const handle = await open(path, 'r');
  try {
    const { size } = await handle.stat();
    const start = Math.max(0, size - TAIL_BYTES);
    const buffer = Buffer.alloc(size - start);
    await handle.read(buffer, 0, buffer.length, start);
    const text = buffer.toString('utf8');
    return start === 0 ? text : text.slice(text.indexOf('\n') + 1);
  } finally {
    await handle.close();
  }
}

/** El último dato de límites que Codex apuntó en sus sesiones recientes. */
export async function readCodexLimits(codexHome: string): Promise<ProviderLimits | null> {
  let best: ProviderLimits | null = null;
  for (const file of await recentCodexSessions(codexHome)) {
    let tail: string;
    try {
      tail = await readTail(file);
    } catch {
      continue;
    }
    const lines = tail.split('\n');
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i];
      if (!line?.includes('"token_count"')) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      const found = codexRateLimit(parsed);
      if (found) {
        if (!best || found.seenAt > best.seenAt) best = found;
        break;
      }
    }
  }
  return best;
}

export interface LimitsDeps {
  codexHome: string;
  /** Lo último que se supo de Claude, guardado entre sesiones. */
  load: () => string | null;
  save: (value: string) => void;
  onChange: (snapshot: LimitsSnapshot) => void;
  now?: () => number;
}

export function createLimits(deps: LimitsDeps) {
  let snapshot: LimitsSnapshot = { ...NO_LIMITS, claude: savedClaude() };
  let timer: ReturnType<typeof setInterval> | null = null;
  let reading: Promise<LimitsSnapshot> | null = null;

  function savedClaude(): ProviderLimits | null {
    try {
      const raw = deps.load();
      const parsed = ProviderLimitsSchema.safeParse(raw ? JSON.parse(raw) : null);
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  function publish(next: LimitsSnapshot): void {
    if (JSON.stringify(next) === JSON.stringify(snapshot)) return;
    snapshot = next;
    deps.onChange(snapshot);
  }

  /** Vuelve a mirar las sesiones de Codex (solo leer archivos). */
  function refresh(): Promise<LimitsSnapshot> {
    reading ??= readCodexLimits(deps.codexHome)
      .then((codex) => {
        publish({ ...snapshot, codex: mergeLimits(snapshot.codex, codex) });
        return snapshot;
      })
      .catch(() => snapshot)
      .finally(() => {
        reading = null;
      });
    return reading;
  }

  return {
    current: () => snapshot,
    refresh,
    /** Lo que Claude Code acaba de contar en la salida de un alumno o del profesor. */
    recordClaude(limits: ProviderLimits): void {
      const claude = mergeLimits(snapshot.claude, limits);
      if (claude) deps.save(JSON.stringify(claude));
      publish({ ...snapshot, claude });
    },
    start(intervalMs = 60_000): void {
      void refresh();
      timer ??= setInterval(() => void refresh(), intervalMs);
      timer.unref?.();
    },
    stop(): void {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

export type Limits = ReturnType<typeof createLimits>;
