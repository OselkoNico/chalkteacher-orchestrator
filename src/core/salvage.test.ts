import { describe, expect, it } from 'vitest';
import { sampleClassroom } from './fixtures/classroom';
import { salvageClassroom } from './salvage';

const T0 = 1_000_000;

describe('recuperar un aula dañada', () => {
  it('una sana se queda igual', () => {
    const state = sampleClassroom(T0);
    expect(salvageClassroom(state)).toEqual({ state, setAside: [] });
  });

  it('lo que esperaba a una tarea apartada va al baúl: nunca arranca solo', () => {
    const state = sampleClassroom(T0);
    const [first, second, ...rest] = state.tasks;
    if (!first || !second) throw new Error('faltan tareas');
    const waiting = {
      ...second,
      status: 'bloqueada' as const,
      agentId: null,
      dependsOn: [first.id],
      waitingReason: `Espera a ${first.id}`,
    };
    const { state: after, setAside } = salvageClassroom({
      ...state,
      tasks: [{ ...first, progress: 'mucho' }, waiting, ...rest],
    });
    expect(setAside.map((x) => x.what)).toEqual([first.id]);
    expect(after.tasks.find((t) => t.id === second.id)).toMatchObject({
      status: 'idea',
      dependsOn: [],
      waitingReason: null,
    });
  });

  it('cada pieza por separado: alumnos, registro, permisos y contadores', () => {
    const state = sampleClassroom(T0);
    const { state: after, setAside } = salvageClassroom({
      ...state,
      agents: [...state.agents, { id: 3 }],
      log: 'nada',
      permissions: { level: 'todo' },
      nextTaskNumber: -1,
    });
    expect(after.agents).toEqual(state.agents);
    expect(after.tasks).toEqual(state.tasks);
    expect(after.log).toEqual([]);
    // Sin saber qué nivel había, el más prudente.
    expect(after.permissions.level).toBe('estricto');
    expect(after.nextTaskNumber).toBeGreaterThan(state.tasks.length);
    expect(setAside.map((x) => x.what).sort()).toEqual([
      'agents',
      'log',
      'nextTaskNumber',
      'permissions',
    ]);
  });

  it('algo que no es un aula se aparta entero y se empieza una nueva', () => {
    const { state, setAside } = salvageClassroom([1, 2]);
    expect(state.tasks).toEqual([]);
    expect(setAside).toEqual([{ what: 'aula', data: [1, 2] }]);
  });
});
