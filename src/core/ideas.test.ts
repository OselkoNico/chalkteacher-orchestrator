import { describe, expect, it } from 'vitest';
import { createClassroom } from './classroom';
import { reducer } from './engine';
import { answerLocally } from './localCommands';
import { fichaToInput } from './teacherBrain';

const idea = {
  title: 'Ordenar el menú',
  assignedAgentId: null,
  dependsOn: [],
  zone: 'menu',
  start: 'idea' as const,
  scheduledAt: null,
};

describe('ideas sin IA', () => {
  it('una idea se apunta sin IA y la elige al ir a la pizarra', () => {
    let state = reducer(createClassroom(), {
      type: 'createTask',
      now: 1,
      input: { ...idea, providerId: '' },
    });
    expect(state.tasks[0]).toMatchObject({ status: 'idea', providerId: '' });

    state = reducer(state, { type: 'activateIdea', now: 2, taskId: 'T1' });
    expect(state.tasks[0]?.status).toBe('idea');

    state = reducer(state, { type: 'activateIdea', now: 3, taskId: 'T1', providerId: 'codex' });
    expect(state.tasks[0]?.providerId).toBe('codex');
    expect(state.tasks[0]?.status).not.toBe('idea');
  });

  it('solo las ideas pueden ir sin IA', () => {
    const state = reducer(createClassroom(), {
      type: 'createTask',
      now: 1,
      input: { ...idea, start: 'ahora', providerId: '' },
    });
    expect(state.tasks).toHaveLength(0);
  });

  it('el chat pide elegir la IA antes de activarla', () => {
    const state = reducer(createClassroom(), {
      type: 'createTask',
      now: 1,
      input: { ...idea, providerId: '' },
    });
    expect(answerLocally(state, 'activa T1').command).toBeUndefined();
  });

  it('el profesor deja la idea sin IA si no se la dicen', () => {
    const ficha = {
      title: 'Ordenar el menú',
      description: 'Agrupa las opciones',
      doneWhen: '',
      limits: '',
      zone: 'menu',
      files: null,
      budget: 'medio' as const,
      gate: false,
      providerId: null,
      assignedAgentId: null,
      dependsOn: [],
      destination: 'baul' as const,
      scheduledAt: null,
      repeat: null,
    };
    const result = fichaToInput(createClassroom(), ficha);
    expect(result.ok && result.input.providerId).toBe('');
    const chosen = fichaToInput(createClassroom(), { ...ficha, providerId: 'codex' });
    expect(chosen.ok && chosen.input.providerId).toBe('codex');
  });
});
