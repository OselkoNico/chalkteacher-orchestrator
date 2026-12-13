import { randomUUID } from 'node:crypto';
import type { FeedBatch, FeedItem, FeedSnapshot, LiveEvent, RunResult } from '../../src/core/live';
import type { PermissionRequest } from '../../src/core/permissions';

/** Cada cuánto sale un lote hacia la ventana mientras los alumnos trabajan. */
export const FEED_FLUSH_MS = 50;
/** Lo último que se recuerda de cada tarea, por si la ventana se recarga. */
export const FEED_KEEP_PER_TASK = 200;
/** De cuántas tareas se recuerda algo (las tocadas más recientemente). */
export const FEED_KEEP_TASKS = 12;

export interface FeedOptions {
  /** Manda un lote a la ventana. */
  send: (batch: FeedBatch) => void;
  flushMs?: number;
  keepPerTask?: number;
  keepTasks?: number;
}

/**
 * El canal de los alumnos hacia la ventana. Numera todo lo que cuentan y lo
 * junta en lotes: con 5 alumnos a la vez la ventana repinta unas 20 veces por
 * segundo como mucho, no una vez por línea. El fin de un turno y los permisos
 * no esperan: salen al momento, detrás de lo que tuviera pendiente, en orden.
 *
 * También recuerda lo último de cada tarea: si la ventana se recarga, lo pide
 * con `snapshot` y, gracias a los números, no aplica nada dos veces.
 */
export function createFeed(options: FeedOptions) {
  const flushMs = options.flushMs ?? FEED_FLUSH_MS;
  const keepPerTask = options.keepPerTask ?? FEED_KEEP_PER_TASK;
  const keepTasks = options.keepTasks ?? FEED_KEEP_TASKS;
  /** Cambia cada vez que se abre la app: los números vuelven a empezar. */
  const run = randomUUID().slice(0, 8);
  let seq = 0;
  let queue: FeedItem[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** Lo último de cada tarea; el orden del Map es de la menos a la más reciente. */
  const history = new Map<string, FeedItem[]>();

  function remember(item: FeedItem): void {
    const list = history.get(item.taskId) ?? [];
    list.push(item);
    if (list.length > keepPerTask) list.splice(0, list.length - keepPerTask);
    // Se vuelve a meter para que pase a ser la más reciente.
    history.delete(item.taskId);
    history.set(item.taskId, list);
    for (const oldest of history.keys()) {
      if (history.size <= keepTasks) break;
      history.delete(oldest);
    }
  }

  function flush(): void {
    if (timer) clearTimeout(timer);
    timer = null;
    if (queue.length === 0) return;
    const items = queue;
    queue = [];
    options.send({ run, items });
  }

  function add(item: FeedItem, now: boolean): void {
    remember(item);
    queue.push(item);
    if (now) flush();
    else timer ??= setTimeout(flush, flushMs);
  }

  return {
    run,
    event(taskId: string, event: LiveEvent): void {
      add({ seq: ++seq, taskId, type: 'evento', event }, false);
    },
    done(taskId: string, result: RunResult): void {
      add({ seq: ++seq, taskId, type: 'fin', result }, true);
    },
    ask(taskId: string, request: PermissionRequest): void {
      add({ seq: ++seq, taskId, type: 'permiso', request }, true);
    },
    /**
     * Lo que necesita una ventana recién cargada: qué tareas siguen en marcha y
     * lo último que contó cada una. Un permiso solo va si aún espera respuesta.
     */
    snapshot(running: string[], asking: (taskId: string) => boolean): FeedSnapshot {
      const items = [...history.values()]
        .flat()
        .filter((item) => item.type !== 'permiso' || asking(item.taskId))
        .sort((a, b) => a.seq - b.seq);
      return { run, running, items };
    },
    close(): void {
      if (timer) clearTimeout(timer);
      timer = null;
      queue = [];
    },
  };
}

export type Feed = ReturnType<typeof createFeed>;
