import { describe, expect, it } from 'vitest';
import { createClassroom } from './classroom';
import { reducer, type Action } from './engine';
import type { FeedItem, LiveEvent } from './live';
import type { ClassroomState } from './types';

/**
 * Cuánto cuesta lo que cuentan 5 alumnos a la vez (lo imprime al pasar). Un aula
 * con historia (40 tareas y el registro lleno) y 5 tareas en marcha; cada
 * ronda son 500 eventos, unos 10 segundos de 5 alumnos hablando mucho.
 * Antes: una copia del aula por evento. Ahora: una por lote de 50 ms.
 */
const T0 = 1_000_000;
const STUDENTS = 5;
const EVENTS = 500;

function busyClassroom(): ClassroomState {
  const base = createClassroom();
  const first = base.agents[0];
  if (!first) throw new Error('El aula de serie no tiene alumnos');
  const extra = ['claude-2', 'claude-3'].map((id, i) => ({
    ...first,
    id,
    name: `Extra ${i}`,
  }));
  let state: ClassroomState = { ...base, agents: [...base.agents, ...extra] };
  const create = (n: number, start: 'ahora' | 'idea'): Action => ({
    type: 'createTask',
    now: T0,
    input: {
      title: `Tarea ${n}`,
      description: 'Algo que hacer, explicado con calma en un par de frases para que pese.',
      providerId: n % 2 ? 'codex' : 'claude',
      assignedAgentId: null,
      dependsOn: [],
      zone: `zona-${n}`,
      start,
      scheduledAt: null,
    },
  });
  for (let n = 0; n < 35; n++) state = reducer(state, create(n, 'idea'));
  for (let n = 0; n < STUDENTS; n++) state = reducer(state, create(n, 'ahora'));
  for (let n = 0; n < 200; n++) state = reducer(state, { type: 'tick', now: T0 + n });
  return state;
}

const state = busyClassroom();
const running = state.tasks.filter((t) => t.status === 'en_marcha').map((t) => t.id);
const event = (n: number): LiveEvent =>
  n % 3 === 0
    ? { kind: 'mensaje', text: 'Reviso el archivo y aplico el cambio pedido. '.repeat(4) }
    : { kind: 'herramienta', tool: 'Terminal', target: `cat src/archivo-${n}.ts`, detail: 'bien' };
const items: FeedItem[] = Array.from({ length: EVENTS }, (_, n) => ({
  seq: n + 1,
  taskId: running[n % running.length] ?? 'T1',
  type: 'evento',
  event: event(n),
}));

/** Milisegundos que tarda la función (la mejor de 3 vueltas, para quitar ruido). */
function measure(fn: () => void): number {
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    fn();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

describe(`${STUDENTS} alumnos, ${EVENTS} eventos`, () => {
  it('en lotes, el aula se copia muchas menos veces y va más rápido', () => {
    const oneByOne = measure(() => {
      let s = state;
      for (const item of items) {
        if (item.type !== 'evento') continue;
        s = reducer(s, { type: 'realActivity', now: T0, taskId: item.taskId, event: item.event });
      }
    });
    // Unos 25 eventos por lote: 5 alumnos muy habladores durante 50 ms.
    const batched = measure(() => {
      let s = state;
      for (let i = 0; i < items.length; i += 25) {
        s = reducer(s, { type: 'realFeed', now: T0, run: 'r', items: items.slice(i, i + 25) });
      }
    });
    console.info(
      `${EVENTS} eventos de ${STUDENTS} alumnos: uno a uno ${oneByOne.toFixed(1)} ms, en lotes ${batched.toFixed(1)} ms`,
    );
    expect(batched).toBeLessThan(oneByOne);
  });
});
