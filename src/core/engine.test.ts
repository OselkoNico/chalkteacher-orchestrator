import { describe, expect, it } from 'vitest';
import { createClassroom } from './classroom';
import { deliver, sampleClassroom } from './fixtures/classroom';
import { agentStatus, MAX_LOG_ENTRIES, reducer, validateNewTask, type Action } from './engine';
import type { ClassroomState, NewTaskInput } from './types';

const T0 = 1_000_000;
const otherAi = { id: 'opencode', name: 'OpenCode', color: '#c9a0dc' };

function newTask(overrides: Partial<NewTaskInput> = {}): NewTaskInput {
  return {
    title: 'Tarea de prueba',
    providerId: 'codex',
    assignedAgentId: null,
    dependsOn: [],
    zone: 'zona-a',
    start: 'ahora',
    scheduledAt: null,
    ...overrides,
  };
}

function run(state: ClassroomState, ...actions: Action[]): ClassroomState {
  return actions.reduce((s, action) => reducer(s, action), state);
}

function ticks(state: ClassroomState, count: number, from = T0): ClassroomState {
  let s = state;
  for (let i = 1; i <= count; i++) s = reducer(s, { type: 'tick', now: from + i * 1000 });
  return s;
}

function task(state: ClassroomState, id: string) {
  const found = state.tasks.find((t) => t.id === id);
  if (!found) throw new Error(`No existe ${id}`);
  return found;
}

function agent(state: ClassroomState, id: string) {
  const found = state.agents.find((a) => a.id === id);
  if (!found) throw new Error(`No existe ${id}`);
  return found;
}

describe('reparto de tareas', () => {
  it('dos tareas independientes avanzan a la vez', () => {
    const s = sampleClassroom(T0);
    expect(task(s, 'T1').status).toBe('en_marcha');
    expect(task(s, 'T2').status).toBe('en_marcha');
    expect(task(s, 'T1').agentId).toBe('codex-1');
    expect(task(s, 'T2').agentId).toBe('claude-1');
  });

  it('una tarea dependiente espera sin despertar a ningún agente', () => {
    let s = sampleClassroom(T0);
    const wakesBefore = s.agents.map((a) => a.wakeCount);

    expect(task(s, 'T3').status).toBe('bloqueada');
    expect(task(s, 'T3').waitingReason).toContain('T1');

    // Claude termina T2 y queda libre, pero T3 sigue esperando a T1.
    s = deliver(s, 'T2', T0 + 9000);
    expect(task(s, 'T2').status).toBe('en_revision');
    expect(agent(s, 'claude-1').currentTaskId).toBeNull();
    expect(task(s, 'T3').status).toBe('bloqueada');
    expect(s.agents.map((a) => a.wakeCount)).toEqual(wakesBefore);
  });

  it('la dependiente arranca cuando apruebas la tarea de la que depende', () => {
    // Claude entrega T2 y queda libre; Capibara entrega T1.
    let s = deliver(deliver(sampleClassroom(T0), 'T2', T0 + 9000), 'T1', T0 + 10_000);
    expect(task(s, 'T1').status).toBe('en_revision');
    expect(task(s, 'T3').status).toBe('bloqueada');

    s = run(s, { type: 'approve', now: T0 + 11_000, taskId: 'T1' });
    expect(task(s, 'T1').status).toBe('terminada');
    expect(task(s, 'T3').status).toBe('en_marcha');
    expect(task(s, 'T3').agentId).toBe('claude-1');
  });

  it('nunca adjudica la misma tarea dos veces ni da dos tareas a un alumno', () => {
    let s = createClassroom();
    for (let i = 0; i < 5; i++) {
      s = run(s, {
        type: 'createTask',
        now: T0,
        input: newTask({ title: `Tarea ${i}`, zone: `z${i}` }),
      });
    }
    // Hay dos alumnos de Codex: solo dos tareas en marcha.
    const running = s.tasks.filter((t) => t.status === 'en_marcha');
    expect(running).toHaveLength(2);
    expect(new Set(running.map((t) => t.agentId)).size).toBe(2);

    for (const a of s.agents) {
      const owned = s.tasks.filter((t) => t.status === 'en_marcha' && t.agentId === a.id);
      expect(owned.length).toBeLessThanOrEqual(1);
    }
  });

  it('dos tareas de la misma zona van en secuencia', () => {
    const s = run(
      createClassroom(),
      { type: 'createTask', now: T0, input: newTask({ title: 'Primera', zone: 'login' }) },
      { type: 'createTask', now: T0, input: newTask({ title: 'Segunda', zone: 'login' }) },
    );
    expect(task(s, 'T1').status).toBe('en_marcha');
    expect(task(s, 'T2').status).toBe('bloqueada');
    expect(task(s, 'T2').waitingReason).toContain('login');
    // Mapache está libre, pero no se le despierta.
    expect(agent(s, 'codex-2').wakeCount).toBe(0);
  });

  it('una tarea asignada a un alumno ocupado le espera aunque haya otro libre', () => {
    const s = run(
      createClassroom(),
      { type: 'createTask', now: T0, input: newTask({ assignedAgentId: 'codex-1', zone: 'a' }) },
      { type: 'createTask', now: T0, input: newTask({ assignedAgentId: 'codex-1', zone: 'b' }) },
    );
    expect(task(s, 'T1').agentId).toBe('codex-1');
    expect(task(s, 'T2').status).toBe('lista');
    expect(agent(s, 'codex-2').currentTaskId).toBeNull();
  });

  it('una tarea sin asignar la coge el primer alumno libre de su IA', () => {
    const s = run(
      createClassroom(),
      { type: 'createTask', now: T0, input: newTask({ assignedAgentId: 'codex-1', zone: 'a' }) },
      { type: 'createTask', now: T0, input: newTask({ zone: 'b' }) },
    );
    expect(task(s, 'T2').agentId).toBe('codex-2');
  });
});

describe('ideas y tareas programadas', () => {
  it('una idea no arranca hasta que la activas', () => {
    let s = ticks(sampleClassroom(T0), 30);
    expect(task(s, 'T4').status).toBe('idea');

    s = run(s, { type: 'activateIdea', now: T0 + 31_000, taskId: 'T4' });
    expect(task(s, 'T4').status).not.toBe('idea');
  });

  it('una programada pasa a la pizarra cuando llega su hora', () => {
    let s = sampleClassroom(T0);
    expect(task(s, 'T5').status).toBe('programada');
    s = ticks(s, 19);
    expect(task(s, 'T5').status).toBe('programada');
    s = ticks(s, 1, T0 + 19_000);
    expect(task(s, 'T5').status).toBe('en_marcha');
  });

  it('una programada sin hora espera a que termine la tarea de la que depende', () => {
    let s = run(sampleClassroom(T0), {
      type: 'createTask',
      now: T0,
      input: newTask({ start: 'programada', dependsOn: ['T1'], zone: 'otra' }),
    });
    const id = `T${s.nextTaskNumber - 1}`;
    expect(task(s, id)).toMatchObject({ status: 'programada', scheduledAt: null });
    s = deliver(ticks(s, 15), 'T1', T0 + 15_000);
    expect(task(s, 'T1').status).toBe('en_revision');
    // Entregada no basta: tiene que estar terminada (aprobada).
    expect(task(s, id).status).toBe('programada');
    s = run(s, { type: 'approve', now: T0 + 16_000, taskId: 'T1' });
    s = ticks(s, 1, T0 + 16_000);
    expect(['lista', 'en_marcha']).toContain(task(s, id).status);
    expect(s.log.map((l) => l.text).join('\n')).toContain(
      `Ya ha terminado T1: ${id} pasa a la pizarra`,
    );
  });

  it('con hora y dependencia, espera a las dos cosas', () => {
    let s = run(sampleClassroom(T0), {
      type: 'createTask',
      now: T0,
      input: newTask({
        start: 'programada',
        dependsOn: ['T1'],
        scheduledAt: T0 + 60_000,
        zone: 'otra',
      }),
    });
    const id = `T${s.nextTaskNumber - 1}`;
    s = deliver(ticks(s, 15), 'T1', T0 + 15_000);
    s = run(s, { type: 'approve', now: T0 + 16_000, taskId: 'T1' });
    s = ticks(s, 10, T0 + 16_000);
    expect(task(s, id).status).toBe('programada');
    s = ticks(s, 40, T0 + 26_000);
    expect(task(s, id).status).not.toBe('programada');
  });
});

describe('aulas y pupitres', () => {
  it('los alumnos nunca cambian de pupitre', () => {
    let s = sampleClassroom(T0);
    const order = s.agents.map((a) => a.id);
    s = deliver(ticks(s, 15), 'T1', T0 + 15_000);
    s = run(s, { type: 'approve', now: T0 + 16_000, taskId: 'T1' });
    s = ticks(s, 15, T0 + 16_000);
    expect(s.agents.map((a) => a.id)).toEqual(order);
  });

  it('una tarea de una IA sin CLI no la coge nadie', () => {
    const s = run(
      { ...createClassroom(), providers: [...createClassroom().providers, otherAi] },
      { type: 'createTask', now: T0, input: newTask({ providerId: 'opencode' }) },
    );
    expect(task(s, 'T1')).toMatchObject({ status: 'lista', agentId: null });
  });
});

describe('validación y robustez', () => {
  it('rechaza datos que no cumplen el esquema', () => {
    const s = createClassroom();
    expect(validateNewTask(s, { title: 'x' }).ok).toBe(false);
    expect(validateNewTask(s, newTask({ title: '  ' })).ok).toBe(false);
    expect(validateNewTask(s, newTask({ start: 'programada', scheduledAt: null })).ok).toBe(false);
  });

  it('rechaza referencias a cosas que no existen', () => {
    const s = createClassroom();
    expect(validateNewTask(s, newTask({ providerId: 'otra' })).ok).toBe(false);
    expect(validateNewTask(s, newTask({ assignedAgentId: 'claude-1' })).ok).toBe(false);
    expect(validateNewTask(s, newTask({ dependsOn: ['T99'] })).ok).toBe(false);
  });

  it('una acción inválida no crea la tarea', () => {
    const s = run(createClassroom(), { type: 'createTask', now: T0, input: { hola: 1 } });
    expect(s.tasks).toHaveLength(0);
  });

  it('no modifica el estado que recibe', () => {
    const s = sampleClassroom(T0);
    const copy = structuredClone(s);
    reducer(s, { type: 'tick', now: T0 + 1000 });
    expect(s).toEqual(copy);
  });

  it('el registro no crece sin límite', () => {
    let s = createClassroom();
    for (let i = 0; i < MAX_LOG_ENTRIES + 50; i++) {
      s = run(s, { type: 'createTask', now: T0, input: { malo: true } });
    }
    expect(s.log).toHaveLength(MAX_LOG_ENTRIES);
  });
});

describe('estado de cada alumno', () => {
  it('distingue trabajando, para revisar, esperando y libre', () => {
    let state = sampleClassroom(T0);
    expect(agentStatus(state, agent(state, 'codex-1'))).toBe('trabajando');
    expect(agentStatus(state, agent(state, 'codex-2'))).toBe('libre');

    state = deliver(state, 'T1', T0 + 12_000); // Capibara entrega T1.
    expect(agentStatus(state, agent(state, 'codex-1'))).toBe('para_revisar');

    // Una tarea asignada a Mapache que depende de otra sin terminar.
    state = run(state, {
      type: 'createTask',
      now: T0 + 20_000,
      input: newTask({ assignedAgentId: 'codex-2', dependsOn: ['T4'] }),
    });
    expect(agentStatus(state, agent(state, 'codex-2'))).toBe('esperando');
  });
});
