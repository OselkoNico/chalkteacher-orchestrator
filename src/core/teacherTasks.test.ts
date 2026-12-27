import { describe, expect, it } from 'vitest';
import { createClassroom } from './classroom';
import {
  reducer,
  taskDoer,
  teacherStatus,
  teacherTask,
  validateNewTask,
  type Action,
} from './engine';
import type { RunResult } from './live';
import { fichaToInput, teacherSystemPrompt, TeacherReplySchema, type Ficha } from './teacherBrain';
import { TEACHER_SEAT, type ClassroomState, type NewTaskInput, type TeacherDoer } from './types';
import { launchPlan } from '../useRealAgents';
import { DEFAULT_LEVELS } from './levels';

const T0 = 1_000_000;

const pulpo: TeacherDoer = {
  animal: 'pulpo',
  name: 'Profesor Pulpo',
  model: 'gpt-6.2-sol',
  effort: 'alta',
};

function run(state: ClassroomState, ...actions: Action[]): ClassroomState {
  return actions.reduce((s, action) => reducer(s, action), state);
}

function ownTask(title: string, zone: string, teacher: TeacherDoer | null = pulpo): Action {
  const input: NewTaskInput = {
    title,
    description: 'Cambia el párrafo de la portada.',
    providerId: 'codex',
    assignedAgentId: null,
    ...(teacher ? { teacher } : {}),
    dependsOn: [],
    zone,
    start: 'ahora',
    scheduledAt: null,
  };
  return { type: 'createTask', now: T0, input };
}

const ok: RunResult = {
  ok: true,
  summary: 'He ampliado el párrafo.',
  error: null,
  usage: { inputTokens: 100, cachedTokens: 50, outputTokens: 10, costUsd: null },
  files: [{ path: 'index.html', added: 3, removed: 1 }],
  sessionId: 'sesion-profe',
  permission: null,
};

describe('tareas que hace el propio profesor', () => {
  it('arranca sin ocupar ningún pupitre y la hace él', () => {
    const state = run(createClassroom(), ownTask('Ampliar el párrafo', 'portada'), {
      type: 'tick',
      now: T0 + 1,
    });
    const task = state.tasks[0];
    expect(task?.status).toBe('en_marcha');
    expect(task?.agentId).toBe(TEACHER_SEAT);
    expect(task?.assignedAgentId).toBeNull();
    expect(task?.branch).toMatch(/^tarea\/t1-/);
    expect(state.agents.every((a) => a.currentTaskId === null)).toBe(true);
    expect(taskDoer(state, task)).toEqual({ animal: 'pulpo', name: 'Profesor Pulpo' });
    expect(state.log.some((l) => l.text.startsWith('Profesor Pulpo coge T1'))).toBe(true);
  });

  it('su recuadro dice que trabaja mientras la hace, que espera si pide permiso, y vuelve a lo de siempre al acabar', () => {
    const idle = createClassroom();
    expect(teacherStatus(idle)).toBeNull();
    const working = run(idle, ownTask('Ampliar el párrafo', 'portada'), {
      type: 'tick',
      now: T0 + 1,
    });
    expect(teacherTask(working)?.id).toBe('T1');
    expect(teacherStatus(working)).toBe('trabajando');

    const asking = run(working, {
      type: 'realFinished',
      now: T0 + 2,
      taskId: 'T1',
      result: {
        ...ok,
        files: [],
        permission: { tool: 'Bash', command: 'npm i zod', reason: 'x', what: '' },
      },
    });
    expect(teacherStatus(asking)).toBe('esperando');

    const done = run(working, { type: 'realFinished', now: T0 + 2, taskId: 'T1', result: ok });
    expect(teacherTask(done)).toBeUndefined();
    expect(teacherStatus(done)).toBeNull();
  });

  it('las tareas de un alumno no cuentan como trabajo del profesor', () => {
    const state = run(createClassroom(), ownTask('De un alumno', 'portada', null), {
      type: 'tick',
      now: T0 + 1,
    });
    expect(state.tasks[0]?.status).toBe('en_marcha');
    expect(teacherStatus(state)).toBeNull();
  });

  it('hace una cosa a la vez: la segunda espera aunque sea de otra zona', () => {
    const state = run(createClassroom(), ownTask('Primera', 'portada'), ownTask('Segunda', 'pie'), {
      type: 'tick',
      now: T0 + 1,
    });
    expect(state.tasks.map((t) => t.status)).toEqual(['en_marcha', 'lista']);
    const after = run(
      state,
      { type: 'realFinished', now: T0 + 2, taskId: 'T1', result: ok },
      {
        type: 'tick',
        now: T0 + 3,
      },
    );
    expect(after.tasks.map((t) => t.status)).toEqual(['en_revision', 'en_marcha']);
  });

  it('su entrega pasa por Revisar y los cambios pedidos le vuelven a él', () => {
    const delivered = run(
      createClassroom(),
      ownTask('Ampliar el párrafo', 'portada'),
      { type: 'tick', now: T0 + 1 },
      { type: 'realFinished', now: T0 + 2, taskId: 'T1', result: ok },
    );
    expect(delivered.tasks[0]?.status).toBe('en_revision');
    const again = run(
      delivered,
      { type: 'requestChanges', now: T0 + 3, taskId: 'T1', feedback: 'Más corto.' },
      { type: 'tick', now: T0 + 4 },
    );
    const task = again.tasks[0];
    expect(task?.status).toBe('en_marcha');
    expect(task?.agentId).toBe(TEACHER_SEAT);
    expect(task?.assignedAgentId).toBeNull();
    expect(task?.sessionId).toBe('sesion-profe');
  });

  it('respeta las zonas: no pisa la de un alumno que trabaja', () => {
    const student: Action = {
      type: 'createTask',
      now: T0,
      input: {
        title: 'Del alumno',
        providerId: 'codex',
        assignedAgentId: 'codex-1',
        dependsOn: [],
        zone: 'portada',
        start: 'ahora',
        scheduledAt: null,
      },
    };
    const state = run(createClassroom(), student, ownTask('Del profesor', 'portada'), {
      type: 'tick',
      now: T0 + 1,
    });
    expect(state.tasks.map((t) => t.status)).toEqual(['en_marcha', 'bloqueada']);
  });

  it('una tarea del profesor no lleva alumno', () => {
    const state = createClassroom();
    const check = validateNewTask(state, {
      title: 'Mal',
      providerId: 'codex',
      assignedAgentId: 'codex-1',
      teacher: pulpo,
      dependsOn: [],
      zone: 'x',
      start: 'ahora',
      scheduledAt: null,
    });
    expect(check.ok).toBe(false);
  });

  it('trabaja con su modelo y su esfuerzo, no con la tabla de los alumnos', () => {
    expect(
      launchPlan(
        { budget: 'bajo', sessionId: null, plan: null, teacher: pulpo },
        DEFAULT_LEVELS,
        'codex',
      ),
    ).toEqual({ model: 'gpt-6.2-sol', effort: 'alta' });
  });
});

describe('el profesor decide hacerlo él', () => {
  const ficha: Ficha = {
    title: 'Ampliar el párrafo',
    description: 'En index.html, cambia el párrafo de la portada por el texto acordado.',
    doneWhen: 'El párrafo explica cómo funciona Chalkteacher.',
    zone: 'portada',
    files: ['index.html'],
    limits: '',
    budget: 'bajo',
    gate: false,
    dependsOn: [],
    providerId: 'claude',
    assignedAgentId: 'claude-1',
    destination: 'baul',
    scheduledAt: null,
    repeat: null,
  };

  it('su ficha va a la pizarra ya, con su IA y sin alumno', () => {
    const result = fichaToInput(createClassroom(), ficha, T0, 'Hazlo más amplio', {
      doer: pulpo,
      provider: 'codex',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input.teacher).toEqual(pulpo);
    expect(result.input.providerId).toBe('codex');
    expect(result.input.assignedAgentId).toBeNull();
    expect(result.input.start).toBe('ahora');
    expect(result.input.request).toBe('Hazlo más amplio');
  });

  it('sin decir nada, no lo hace él', () => {
    const parsed = TeacherReplySchema.parse({ reply: 'ok', ready: false, ficha: null });
    expect(parsed.doItMyself).toBe(false);
  });

  it('sus instrucciones le dicen que lo pequeño lo hace él, sin pasárselo a Osel', () => {
    const prompt = teacherSystemPrompt('Pulpo');
    expect(prompt).toContain('doItMyself=true');
    expect(prompt).toContain('Nunca le pidas a Osel que haga él el cambio');
    expect(prompt).not.toContain('dale a Osel el cambio exacto');
  });
});
