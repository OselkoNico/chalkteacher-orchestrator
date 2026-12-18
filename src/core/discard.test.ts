import { describe, expect, it } from 'vitest';
import { createClassroom } from './classroom';
import { reducer } from './engine';
import { dropDemoLeftovers } from './legacy';

describe('descartar una entrega', () => {
  it('sale de «Revisar» y deja libre a su alumno', () => {
    let state = reducer(createClassroom(), {
      type: 'createTask',
      now: 1,
      input: {
        title: 'login con Enter',
        providerId: 'codex',
        assignedAgentId: null,
        dependsOn: [],
        zone: 'login',
        start: 'idea',
        scheduledAt: null,
      },
    });
    const agent = state.agents[0];
    const task = state.tasks[0];
    if (!task || !agent) throw new Error('sin tarea');
    state = { ...state, tasks: [{ ...task, status: 'en_revision', agentId: agent.id }] };
    state = reducer(state, { type: 'discard', now: 2, taskId: task.id });
    expect(state.tasks[0]).toMatchObject({ discarded: true, archived: true, status: 'idea' });
    state = reducer(state, { type: 'activateIdea', taskId: task.id, now: 3 });
    expect(state.tasks[0]?.status).toBe('idea');
    const restored = reducer(JSON.parse(JSON.stringify(state)), {
      type: 'recover',
      taskId: task.id,
      now: 4,
    });
    expect(restored.tasks[0]).toMatchObject({
      status: 'en_revision',
      archived: false,
      discarded: false,
    });
    expect(state.tasks.filter((t) => t.status === 'en_revision')).toHaveLength(0);
  });

  it('las que se quedaron en revisión al descartarlas, se arreglan al abrir', () => {
    const raw = {
      agents: [],
      tasks: [{ id: 'T1', status: 'en_revision', discarded: true }],
    };
    expect(dropDemoLeftovers(raw)).toMatchObject({ tasks: [{ status: 'idea' }] });
  });
});
