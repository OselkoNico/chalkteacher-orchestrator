import { describe, expect, it } from 'vitest';
import { createClassroom } from './classroom';
import { heldByAi, reducer } from './engine';
import { deliver } from './fixtures/classroom';
import { limitPause, NO_LIMITS, type LimitsSnapshot, type LimitWindow } from './limits';
import { ClassroomStateSchema, type ClassroomState, type NewTaskInput } from './types';

const T0 = Date.parse('2026-12-27T10:00:00Z');
const HOUR = 3600_000;
const at = (usedPercent: number, resetsAt: number | null = T0 + HOUR): LimitWindow => ({
  usedPercent,
  resetsAt,
});
const codex = (fiveHour: LimitWindow | null, weekly: LimitWindow | null): LimitsSnapshot => ({
  claude: null,
  codex: { fiveHour, weekly, seenAt: T0 },
});
const FULL = codex(at(95), at(20, T0 + 90 * HOUR));

function create(
  state: ClassroomState,
  limits: LimitsSnapshot,
  overrides: Partial<NewTaskInput> = {},
): ClassroomState {
  const input = {
    title: 'Tarea',
    providerId: 'codex',
    assignedAgentId: null,
    dependsOn: [],
    zone: `zona-${state.nextTaskNumber}`,
    start: 'ahora',
    scheduledAt: null,
    ...overrides,
  };
  return reducer(state, { type: 'createTask', now: T0, input }, limits);
}
const status = (state: ClassroomState) => state.tasks.map((t) => t.status);

describe('limitPause', () => {
  it('frena desde el 95 % en cualquiera de las dos ventanas', () => {
    expect(limitPause(codex(at(94.9), at(94.9)).codex, T0)).toBeNull();
    expect(limitPause(codex(at(95), null).codex, T0)).toEqual({ resetsAt: T0 + HOUR });
    expect(limitPause(codex(null, at(100)).codex, T0)).toEqual({ resetsAt: T0 + HOUR });
  });

  it('con las dos llenas espera a la última en reiniciarse', () => {
    const both = codex(at(99), at(96, T0 + 50 * HOUR)).codex;
    expect(limitPause(both, T0)).toEqual({ resetsAt: T0 + 50 * HOUR });
    expect(limitPause(both, T0 + 2 * HOUR)).toEqual({ resetsAt: T0 + 50 * HOUR });
    expect(limitPause(both, T0 + 50 * HOUR)).toBeNull();
  });

  it('sin dato no frena, y sin hora de reinicio caduca con su ventana', () => {
    expect(limitPause(null, T0)).toBeNull();
    const unknown = codex(at(97, null), null).codex;
    expect(limitPause(unknown, T0 + 4 * HOUR)).toEqual({ resetsAt: null });
    expect(limitPause(unknown, T0 + 5 * HOUR)).toBeNull();
  });
});

describe('reparto con una IA sin sesión', () => {
  const tick = (state: ClassroomState, seconds: number, signedOut: ('codex' | 'claude')[]) =>
    reducer(state, { type: 'tick', now: T0 + seconds * 1000 }, NO_LIMITS, signedOut);
  /** Una tarea de Codex y otra de Claude, listas y sin empezar. */
  const ready = () => {
    const state = create(create(createClassroom(), FULL, { start: 'idea' }), FULL, {
      providerId: 'claude',
      start: 'idea',
    });
    for (const task of state.tasks) task.status = 'lista';
    return state;
  };

  it('sus tareas esperan, las de la otra empiezan, y siguen solas al iniciar sesión', () => {
    let state = tick(ready(), 1, ['codex']);
    expect(status(state)).toEqual(['bloqueada', 'en_marcha']);
    expect(state.tasks[0]?.waitingReason).toBe('Codex no tiene la sesión iniciada');
    const lines = state.log.length;
    state = tick(state, 2, ['codex']);
    expect(state.log).toHaveLength(lines);
    state = tick(state, 3, []);
    expect(status(state)).toEqual(['en_marcha', 'en_marcha']);
  });

  it('«Empezar ya» se lo salta una vez', () => {
    let state = tick(ready(), 1, ['codex']);
    const [task] = state.tasks;
    if (!task) throw new Error('Falta T1');
    expect(heldByAi(state, task, NO_LIMITS, T0)).toBe(false);
    expect(heldByAi(state, task, NO_LIMITS, T0, ['codex'])).toBe(true);
    const skip = { type: 'ignoreLimit', now: T0 + 2, taskId: 'T1' } as const;
    state = reducer(state, skip, NO_LIMITS, ['codex']);
    expect(state.tasks[0]).toMatchObject({ status: 'en_marcha' });
    expect(state.tasks[0]?.ignoreLimit).toBeUndefined();
  });

  it('sin sesión y al límite, dice primero lo de la sesión', () => {
    const state = reducer(ready(), { type: 'tick', now: T0 }, FULL, ['codex']);
    expect(state.tasks[0]?.waitingReason).toContain('sesión');
  });
});

describe('reparto con una IA al límite', () => {
  it('sus tareas esperan sin ocupar a nadie, y las de la otra IA empiezan', () => {
    const state = create(create(createClassroom(), FULL), FULL, { providerId: 'claude' });
    expect(status(state)).toEqual(['bloqueada', 'en_marcha']);
    expect(state.tasks[0]?.waitingReason).toContain('Codex');
    expect(state.tasks[0]?.attempts).toBe(0);
  });

  it('sigue sola al reiniciarse el límite, y solo lo apunta una vez', () => {
    let state = create(createClassroom(), FULL);
    const lines = state.log.length;
    for (const minutes of [1, 2, 59])
      state = reducer(state, { type: 'tick', now: T0 + minutes * 60_000 }, FULL);
    expect(status(state)).toEqual(['bloqueada']);
    expect(state.log).toHaveLength(lines);
    state = reducer(state, { type: 'tick', now: T0 + HOUR }, FULL);
    expect(status(state)).toEqual(['en_marcha']);
  });

  it('lo que ya está en marcha sigue y se entrega; los cambios que pidas esperan', () => {
    let state = create(createClassroom(), NO_LIMITS);
    state = reducer(state, { type: 'tick', now: T0 + 1 }, FULL);
    expect(status(state)).toEqual(['en_marcha']);
    state = deliver(state, 'T1', T0 + 2);
    state = reducer(
      state,
      { type: 'requestChanges', now: T0 + 3, taskId: 'T1', feedback: 'Otro color' },
      FULL,
    );
    expect(status(state)).toEqual(['bloqueada']);
    state = reducer(state, { type: 'tick', now: T0 + HOUR }, FULL);
    expect(state.tasks[0]).toMatchObject({ status: 'en_marcha', changesRequested: 'Otro color' });
  });

  it('las tareas del propio profesor también esperan', () => {
    const teacher = { animal: 'pulpo', name: 'Profesor Pulpo', model: 'm', effort: 'media' };
    const state = create(createClassroom(), FULL, { teacher } as Partial<NewTaskInput>);
    expect(status(state)).toEqual(['bloqueada']);
  });

  it('«Empezar ya» se salta el límite una vez, y se conserva al guardar', () => {
    let state = create(create(createClassroom(), FULL), FULL);
    state = reducer(state, { type: 'ignoreLimit', now: T0 + 1, taskId: 'T1' }, FULL);
    expect(status(state)).toEqual(['en_marcha', 'bloqueada']);
    expect(state.tasks[0]?.ignoreLimit).toBeUndefined();
    const saved = { ...state, tasks: state.tasks.map((t) => ({ ...t, ignoreLimit: true })) };
    expect(ClassroomStateSchema.parse(saved).tasks[1]?.ignoreLimit).toBe(true);
  });

  it('«Empezar ya» no se salta otra espera', () => {
    let state = create(createClassroom(), NO_LIMITS);
    state = create(state, FULL, { dependsOn: ['T1'] });
    const [, task] = state.tasks;
    if (!task) throw new Error('Falta T2');
    expect(heldByAi(state, task, FULL, T0)).toBe(false);
    state = reducer(state, { type: 'ignoreLimit', now: T0 + 1, taskId: 'T2' }, FULL);
    expect(status(state)).toEqual(['en_marcha', 'bloqueada']);
    expect(state.tasks[1]?.ignoreLimit).toBeUndefined();
  });
});
