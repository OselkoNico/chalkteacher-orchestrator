import { describe, expect, it } from 'vitest';
import { createClassroom } from './classroom';
import { sampleClassroom } from './fixtures/classroom';
import { dropDemoLeftovers } from './legacy';
import { ClassroomStateSchema } from './types';

const T0 = 1_000_000;

/** Un aula como la guardaban las versiones con modo demo. */
function demoEra() {
  const state = sampleClassroom(T0);
  return {
    ...state,
    providers: [...state.providers, { id: 'opencode', name: 'OpenCode', color: '#c9a0dc' }],
    agents: [
      ...state.agents.map((a) => ({
        ...a,
        model: 'simulado',
        effort: 'media',
        speed: 10,
        real: a.id === 'codex-2',
      })),
      {
        id: 'opencode-1',
        name: 'OpenCode 1',
        animal: 'gato',
        color: '#c9a0dc',
        providerId: 'opencode',
        model: 'simulado',
        effort: 'media',
        speed: 15,
        currentTaskId: null,
        wakeCount: 0,
        real: false,
      },
    ],
    tasks: [
      ...state.tasks.map((t) => ({ ...t, real: false })),
      // Una tarea de verdad, hecha por Mapache con su CLI.
      {
        ...state.tasks[3],
        id: 'T6',
        title: 'Arreglar el login',
        status: 'en_revision',
        agentId: 'codex-2',
        real: true,
      },
      // Una tuya que aún no había empezado.
      {
        ...state.tasks[3],
        id: 'T7',
        title: 'Probar el guardado',
        status: 'lista',
        dependsOn: ['T1'],
        real: false,
      },
      { ...state.tasks[3], id: 'T8', title: 'Para OpenCode', providerId: 'opencode', real: false },
    ],
  };
}

describe('aulas guardadas cuando había modo demo', () => {
  it('quita lo simulado y el aula de ejemplo, y deja lo real', () => {
    const parsed = ClassroomStateSchema.parse(dropDemoLeftovers(demoEra()));
    expect(parsed.providers.map((p) => p.id)).toEqual(['claude', 'codex']);
    expect(parsed.agents.map((a) => a.id)).toEqual(['claude-1', 'codex-1', 'codex-2']);
    expect(parsed.agents.every((a) => a.currentTaskId === null)).toBe(true);
    expect(parsed.agents[0]).not.toHaveProperty('speed');
    expect(parsed.tasks.map((t) => [t.id, t.status])).toEqual([
      ['T6', 'en_revision'],
      // Lo que no había empezado va al baúl: nada arranca un CLI sin que lo actives.
      ['T7', 'idea'],
    ]);
    expect(parsed.tasks[1]?.dependsOn).toEqual([]);
  });

  it('un aula de ahora no cambia', () => {
    const state = sampleClassroom(T0);
    expect(dropDemoLeftovers(state)).toBe(state);
    expect(dropDemoLeftovers(createClassroom())).toEqual(createClassroom());
    expect(dropDemoLeftovers(null)).toBeNull();
  });
});
