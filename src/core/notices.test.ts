import { describe, expect, it } from 'vitest';
import { createEmptyClassroom } from './demo';
import { reducer, type Action } from './engine';
import type { RunResult } from './live';
import { activeNotices, briefsFor, firstWords, isPending, resolvedLabel } from './notices';
import { buildPrompt } from './live';
import { buildTeacherPrompt } from './teacherBrain';
import type { ClassroomState } from './types';

const T0 = 1_000_000;

function run(state: ClassroomState, ...actions: Action[]): ClassroomState {
  return actions.reduce(reducer, state);
}

/** Capibara (Codex) real con la tarea T1 en marcha. */
function realClassroom(): ClassroomState {
  return run(
    createEmptyClassroom(),
    { type: 'setAgentReal', now: T0, agentId: 'codex-1', real: true },
    {
      type: 'createTask',
      now: T0,
      input: {
        title: 'Cambiar el saludo',
        providerId: 'codex',
        assignedAgentId: 'codex-1',
        dependsOn: [],
        zone: 'portada',
        start: 'ahora',
        scheduledAt: null,
      },
    },
  );
}

const ok: RunResult = {
  ok: true,
  summary: 'He cambiado el saludo.',
  error: null,
  usage: { inputTokens: 100, cachedTokens: 0, outputTokens: 10, costUsd: null },
  files: [{ path: 'saludo.ts', added: 1, removed: 1 }],
  sessionId: 'sesion-123',
  permission: null,
};

const finish = (result: Partial<RunResult> = {}): Action => ({
  type: 'realFinished',
  now: T0,
  taskId: 'T1',
  result: { ...ok, ...result },
});

describe('avisos de los alumnos en el chat del profesor', () => {
  it('una entrega es un aviso y se pliega al aprobarla', () => {
    const state = run(realClassroom(), finish());
    const [notice] = activeNotices(state);
    expect(notice).toMatchObject({ kind: 'revision', taskId: 'T1' });
    if (!notice) return;

    const approved = run(state, { type: 'approve', now: T0, taskId: 'T1' });
    expect(isPending(approved, notice)).toBe(false);
    expect(resolvedLabel(approved, notice)).toBe('aprobada');
  });

  it('un permiso pendiente es un aviso; al responderlo deja de serlo', () => {
    const asking = run(
      realClassroom(),
      finish({ permission: { tool: 'Bash', command: 'npm i zod', reason: 'validar', what: '' } }),
    );
    const [notice] = activeNotices(asking);
    expect(notice?.kind).toBe('permiso');
    if (!notice) return;
    const answered = run(asking, {
      type: 'answerPermission',
      now: T0,
      taskId: 'T1',
      allow: true,
    });
    expect(isPending(answered, notice)).toBe(false);
  });

  it('fallo y permiso denegado son avisos distintos', () => {
    const failed = run(realClassroom(), finish({ ok: false, error: 'Sin cuota', files: [] }));
    expect(activeNotices(failed)[0]?.kind).toBe('fallo');

    const denied = run(
      realClassroom(),
      finish({ permission: { tool: 'Bash', command: 'npm i zod', reason: '', what: '' } }),
      { type: 'answerPermission', now: T0, taskId: 'T1', allow: false },
    );
    expect(activeNotices(denied)[0]?.kind).toBe('denegado');
  });

  it('cada intento es un aviso nuevo: el mismo nunca sale dos veces', () => {
    const first = run(realClassroom(), finish());
    const again = run(
      first,
      { type: 'requestChanges', now: T0, taskId: 'T1', feedback: 'más corto' },
      finish(),
    );
    expect(activeNotices(first)[0]?.key).not.toBe(activeNotices(again)[0]?.key);
  });
});

describe('Pedir cambios y Descartar en Revisar', () => {
  it('pedir cambios devuelve la tarea al mismo alumno con su sesión', () => {
    const state = run(realClassroom(), finish(), {
      type: 'requestChanges',
      now: T0,
      taskId: 'T1',
      feedback: 'el saludo en mayúsculas',
    });
    const task = state.tasks[0];
    expect(task).toMatchObject({
      status: 'en_marcha',
      agentId: 'codex-1',
      assignedAgentId: 'codex-1',
      sessionId: 'sesion-123',
      changesRequested: 'el saludo en mayúsculas',
      branch: 'tarea/t1-cambiar-el-saludo',
    });
    // Sus tokens anteriores se siguen sumando.
    expect(task?.usageBefore).toMatchObject({ inputTokens: 100 });
    if (task) expect(buildPrompt(task)).toContain('Cambios pedidos: el saludo en mayúsculas');

    const done = run(state, finish());
    expect(done.tasks[0]).toMatchObject({ status: 'en_revision', changesRequested: null });
    expect(done.tasks[0]?.usage?.inputTokens).toBe(200);
  });

  it('si el alumno está ocupado, la tarea espera a que se libere', () => {
    let state = run(realClassroom(), finish(), {
      type: 'createTask',
      now: T0,
      input: {
        title: 'Otra cosa',
        providerId: 'codex',
        assignedAgentId: 'codex-1',
        dependsOn: [],
        zone: 'otra',
        start: 'ahora',
        scheduledAt: null,
      },
    });
    state = run(state, { type: 'requestChanges', now: T0, taskId: 'T1', feedback: 'arréglalo' });
    expect(state.tasks[0]).toMatchObject({ status: 'lista', assignedAgentId: 'codex-1' });
  });

  it('sin texto no se devuelve nada', () => {
    const state = run(realClassroom(), finish(), {
      type: 'requestChanges',
      now: T0,
      taskId: 'T1',
      feedback: '   ',
    });
    expect(state.tasks[0]?.status).toBe('en_revision');
  });

  it('descartar una entrega la quita de la pizarra y de los avisos', () => {
    const state = run(realClassroom(), finish(), { type: 'discard', now: T0, taskId: 'T1' });
    expect(state.tasks[0]).toMatchObject({ discarded: true, archived: true });
    expect(activeNotices(state)).toEqual([]);
  });

  it('no se descarta una tarea en marcha', () => {
    const state = run(realClassroom(), { type: 'discard', now: T0, taskId: 'T1' });
    expect(state.tasks[0]?.discarded).toBe(false);
  });
});

describe('resumen corto para el profesor', () => {
  it('solo si Osel pregunta por la tarea o tiene que decidir', () => {
    const long = Array.from({ length: 500 }, (_, i) => `palabra${i}`).join(' ');
    const state = run(realClassroom(), finish({ summary: long }));

    expect(briefsFor(state, 'añade un botón de ayuda')).toEqual([]);
    const [brief] = briefsFor(state, '¿cómo va?');
    expect(brief).toContain('T1 «Cambiar el saludo»');
    expect(brief).toContain('saludo.ts +1/−1');
    expect(brief).toContain('palabra199…');
    expect(brief).not.toContain('palabra200');
    expect(briefsFor(state, 'qué hizo t1')).toHaveLength(1);
  });

  it('va en el mensaje al profesor solo cuando hace falta', () => {
    const state = run(realClassroom(), finish());
    expect(buildTeacherPrompt(state, '¿qué opinas de T1?', null)).toContain('<tareas>');
    expect(buildTeacherPrompt(state, 'prepara una tarea nueva', null)).not.toContain('<tareas>');
  });

  it('firstWords corta por palabras', () => {
    expect(firstWords('uno dos tres', 2)).toBe('uno dos…');
    expect(firstWords('uno dos', 5)).toBe('uno dos');
  });
});
