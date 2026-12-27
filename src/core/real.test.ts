import { describe, expect, it } from 'vitest';
import { createClassroom } from './classroom';
import { boardStatus, interruptRealTasks, reducer, type Action } from './engine';
import { agentLabel, agentModel, buildPrompt, formatTokens, type RunResult } from './live';
import type { ClassroomState } from './types';

const T0 = 1_000_000;

function run(state: ClassroomState, ...actions: Action[]): ClassroomState {
  return actions.reduce((s, action) => reducer(s, action), state);
}

/** Aula vacía con Capibara (Codex) como alumna real y una tarea para ella. */
function realClassroom(): ClassroomState {
  return run(createClassroom(), {
    type: 'createTask',
    now: T0,
    input: {
      title: 'Cambiar el saludo',
      description: 'Que salude a Osel.',
      doneWhen: 'Las pruebas pasan.',
      limits: 'No toques el CSS.',
      providerId: 'codex',
      assignedAgentId: 'codex-1',
      dependsOn: [],
      zone: 'portada',
      start: 'ahora',
      scheduledAt: null,
    },
  });
}

const ok: RunResult = {
  ok: true,
  summary: 'He cambiado el saludo.',
  error: null,
  usage: { inputTokens: 100, cachedTokens: 50, outputTokens: 10, costUsd: null },
  files: [{ path: 'saludo.ts', added: 1, removed: 1 }],
  sessionId: 'sesion-123',
  permission: null,
};

describe('alumnos reales en el motor', () => {
  it('una tarea de una IA sin CLI no se adjudica a nadie', () => {
    const base = createClassroom();
    const state = run(
      {
        ...base,
        providers: [...base.providers, { id: 'opencode', name: 'OpenCode', color: '#c9a0dc' }],
      },
      {
        type: 'createTask',
        now: T0,
        input: {
          title: 'Algo para OpenCode',
          providerId: 'opencode',
          assignedAgentId: null,
          dependsOn: [],
          zone: 'otra',
          start: 'ahora',
          scheduledAt: null,
        },
      },
    );
    expect(state.tasks[0]).toMatchObject({ status: 'lista', agentId: null });
  });

  it('su tarea no avanza con el reloj, sino con lo que cuenta el CLI', () => {
    let state = realClassroom();
    const t = () => state.tasks[0];
    expect(t()).toMatchObject({ status: 'en_marcha', files: [], progress: 0 });

    state = run(state, { type: 'tick', now: T0 + 1000 }, { type: 'tick', now: T0 + 2000 });
    expect(t()?.progress).toBe(0);

    state = run(
      state,
      {
        type: 'realActivity',
        now: T0,
        taskId: 'T1',
        event: { kind: 'herramienta', tool: 'Editar', target: 'saludo.ts', detail: '' },
      },
      {
        type: 'realActivity',
        now: T0,
        taskId: 'T1',
        event: { kind: 'uso', usage: ok.usage },
      },
    );
    expect(t()).toMatchObject({
      progress: 0,
      lastActivityAt: T0,
      files: ['saludo.ts'],
      usage: ok.usage,
    });
    const current = t();
    if (!current) throw new Error('Falta T1');
    expect(current.files).toEqual(['saludo.ts']);

    // Un CLI no puede colar eventos raros.
    state = run(state, { type: 'realActivity', now: T0, taskId: 'T1', event: { kind: 'x' } });
    for (let i = 1; i <= 30; i++)
      state = run(state, {
        type: 'realActivity',
        now: T0 + i,
        taskId: 'T1',
        event: { kind: 'herramienta', tool: 'Editar', target: 'saludo.ts', detail: '' },
      });
    expect(t()?.progress).toBe(0);
    expect(t()?.lastActivityAt).toBe(T0 + 30);
  });

  it('apunta con qué nivel se lanzó y lo olvida al empezar de cero', () => {
    const plan = { model: 'opus', effort: 'alta' as const };
    const launched = run(realClassroom(), {
      type: 'realActivity',
      now: T0,
      taskId: 'T1',
      event: { kind: 'nivel', plan },
    });
    expect(launched.tasks[0]?.plan).toEqual(plan);
    const failed = run(launched, {
      type: 'realFinished',
      now: T0,
      taskId: 'T1',
      result: { ...ok, ok: false, error: 'falló', files: [], sessionId: null },
    });
    const again = run(failed, { type: 'activateIdea', now: T0, taskId: 'T1' });
    expect(again.tasks[0]?.status).toBe('en_marcha');
    expect(again.tasks[0]?.plan).toBeNull();
  });

  it('al terminar bien se entrega con sus cambios reales', () => {
    const state = run(realClassroom(), { type: 'realFinished', now: T0, taskId: 'T1', result: ok });
    expect(state.tasks[0]).toMatchObject({
      status: 'en_revision',
      progress: 100,
      changes: ok.files,
      summary: 'He cambiado el saludo.',
    });
    expect(state.agents.find((a) => a.id === 'codex-1')?.currentTaskId).toBeNull();
  });

  it('si termina bien sin tocar archivos, entrega su informe para revisar', () => {
    const report =
      '## Revisión\n\n| Prioridad | Cambio |\n|---|---|\n| Alta | Validar `JWT_SECRET` |';
    const state = run(
      realClassroom(),
      {
        type: 'realActivity',
        now: T0,
        taskId: 'T1',
        event: { kind: 'modelo', model: 'gpt-6.2-sol' },
      },
      {
        type: 'realFinished',
        now: T0,
        taskId: 'T1',
        result: { ...ok, summary: report, files: [] },
      },
    );
    expect(state.tasks[0]).toMatchObject({
      status: 'en_revision',
      changes: [],
      failure: null,
      summary: report,
      model: 'gpt-6.2-sol',
    });
  });

  it('un informe que se dio por fallo en una versión anterior pasa a revisar al abrir', () => {
    const failed = run(realClassroom(), {
      type: 'realFinished',
      now: T0,
      taskId: 'T1',
      result: { ...ok, files: [] },
    });
    // Así lo dejaba la versión anterior.
    const old = structuredClone(failed);
    Object.assign(old.tasks[0] ?? {}, {
      status: 'idea',
      progress: 0,
      failure: 'Terminó sin cambiar ningún archivo.',
    });
    expect(interruptRealTasks(old, T0).tasks[0]).toMatchObject({
      status: 'en_revision',
      failure: null,
    });
  });

  it('si falla o no deja nada, vuelve a ideas con el motivo y se puede reintentar', () => {
    let state = run(realClassroom(), {
      type: 'realFinished',
      now: T0,
      taskId: 'T1',
      result: { ...ok, ok: false, error: 'Sin cuota', files: [] },
    });
    expect(state.tasks[0]).toMatchObject({ status: 'idea', failure: 'Sin cuota' });

    state = run(state, { type: 'activateIdea', now: T0, taskId: 'T1' });
    expect(state.tasks[0]).toMatchObject({ status: 'en_marcha', failure: null });

    state = run(state, {
      type: 'realFinished',
      now: T0,
      taskId: 'T1',
      result: { ...ok, summary: '  ', files: [] },
    });
    expect(state.tasks[0]?.failure).toBe('Terminó sin cambiar ningún archivo ni dejar informe.');
  });

  it('al abrir la app, lo que se quedó a medias sin sesión vuelve a ideas y no se relanza solo', () => {
    const state = interruptRealTasks(realClassroom(), T0);
    expect(state.tasks[0]).toMatchObject({ status: 'idea', interruption: null });
    expect(state.tasks[0]?.failure).toContain('La app se cerró mientras trabajaba');
    expect(state.agents.find((a) => a.id === 'codex-1')?.currentTaskId).toBeNull();
  });

  it('guarda la sesión del CLI en cuanto empieza', () => {
    const state = run(realClassroom(), {
      type: 'realActivity',
      now: T0,
      taskId: 'T1',
      event: { kind: 'sesion', sessionId: 'hilo-1-de-prueba' },
    });
    expect(state.tasks[0]?.sessionId).toBe('hilo-1-de-prueba');
  });

  describe('si la app se cierra a mitad con la sesión guardada', () => {
    const working = () =>
      run(
        realClassroom(),
        {
          type: 'realActivity',
          now: T0,
          taskId: 'T1',
          event: { kind: 'sesion', sessionId: 'hilo-1-de-prueba' },
        },
        {
          type: 'realActivity',
          now: T0,
          taskId: 'T1',
          event: {
            kind: 'uso',
            usage: { inputTokens: 100, cachedTokens: 0, outputTokens: 10, costUsd: null },
          },
        },
      );

    it('espera con su alumno y su carpeta a que pulses «Reanudar»', () => {
      const state = interruptRealTasks(working(), T0);
      expect(state.tasks[0]).toMatchObject({
        status: 'en_marcha',
        interruption: 'esperando',
        sessionId: 'hilo-1-de-prueba',
      });
      expect(state.agents.find((a) => a.id === 'codex-1')?.currentTaskId).toBe('T1');
      const task = state.tasks[0];
      if (!task) throw new Error('Falta la tarea');
      expect(boardStatus(task)).toBe('bloqueada');
      // Volver a abrir la app otra vez no cambia nada.
      expect(interruptRealTasks(state, T0).tasks[0]?.interruption).toBe('esperando');
    });

    it('«Reanudar» sigue su sesión y suma los tokens de antes', () => {
      let state = run(interruptRealTasks(working(), T0), {
        type: 'resumeInterrupted',
        now: T0,
        taskId: 'T1',
      });
      expect(state.tasks[0]).toMatchObject({ status: 'en_marcha', interruption: 'reanudando' });
      state = run(state, {
        type: 'realFinished',
        now: T0,
        taskId: 'T1',
        result: {
          ...ok,
          usage: { inputTokens: 50, cachedTokens: 0, outputTokens: 5, costUsd: null },
        },
      });
      expect(state.tasks[0]).toMatchObject({ status: 'en_revision', interruption: null });
      expect(state.tasks[0]?.usage?.inputTokens).toBe(150);
    });

    it('si se vuelve a cerrar mientras se reanudaba, vuelve a esperar', () => {
      const state = run(interruptRealTasks(working(), T0), {
        type: 'resumeInterrupted',
        now: T0,
        taskId: 'T1',
      });
      expect(interruptRealTasks(state, T0).tasks[0]?.interruption).toBe('esperando');
    });

    it('si no la reanudas, vuelve a ideas con su carpeta para reintentar o descartar', () => {
      const state = run(interruptRealTasks(working(), T0), {
        type: 'abandonInterrupted',
        now: T0,
        taskId: 'T1',
      });
      expect(state.tasks[0]).toMatchObject({ status: 'idea', interruption: null });
      expect(state.tasks[0]?.failure).toContain('no la reanudaste');
      expect(state.agents.find((a) => a.id === 'codex-1')?.currentTaskId).toBeNull();
    });
  });
});

describe('agente y modelo de cada alumno', () => {
  const clis = {
    codex: { version: '0.174.0', model: 'gpt-6.2-sol', signedIn: true },
    claude: { version: '3.1.0', model: null, signedIn: true },
  };

  it('un alumno real enseña su CLI y el modelo con el que trabaja', () => {
    const state = realClassroom();
    const tortuga = state.agents.find((a) => a.id === 'codex-1');
    const zorro = state.agents.find((a) => a.id === 'claude-1');
    if (!tortuga || !zorro) throw new Error('Faltan alumnos');
    expect(agentLabel(tortuga, 'Codex', clis)).toBe('Codex · gpt-6.2-sol');
    expect(agentLabel(tortuga, 'Codex', clis, null, null, 'media')).toBe(
      'Codex · gpt-6.2-sol · esfuerzo medio',
    );
    // Lo que dijo el CLI en la tarea manda sobre la configuración.
    expect(agentModel(tortuga, clis, 'gpt-6.2-sol-mini')).toBe('gpt-6.2-sol-mini');
    expect(agentModel(zorro, clis)).toMatch(/^modelo por defecto/);
    expect(agentModel(zorro, clis, null, 'claude-opus-5-5')).toBe('claude-opus-5-5');
    // Ya trabajó con el modelo de su nivel: enseña ese, no el de tu configuración.
    expect(agentModel(tortuga, clis, null, 'gpt-6-luna')).toBe('gpt-6-luna');
  });
});

describe('el encargo para el CLI', () => {
  it('lleva lo que pediste y las reglas, sin relleno', () => {
    const state = realClassroom();
    const first = state.tasks[0];
    if (!first) throw new Error('Falta T1');
    const prompt = buildPrompt(first);
    expect(prompt).toContain('Tarea T1: Cambiar el saludo');
    expect(prompt).toContain('Que salude a Osel.');
    expect(prompt).toContain('Está terminada cuando: Las pruebas pasan.');
    expect(prompt).toContain('Límites: No toques el CSS.');
    expect(prompt).toContain('No hagas commit');
    expect(prompt.length).toBeLessThan(1000);
  });

  it('los tokens se leen en corto', () => {
    expect(formatTokens(950)).toBe('950');
    expect(formatTokens(12_345)).toBe('12,3 mil');
    expect(formatTokens(2_500_000)).toBe('2,5 M');
  });
});

describe('lo que cuentan los alumnos, en lotes numerados', () => {
  const tool = (seq: number, target: string) => ({
    seq,
    taskId: 'T1',
    type: 'evento' as const,
    event: { kind: 'herramienta' as const, tool: 'Editar' as const, target, detail: '' },
  });

  it('aplica un lote entero y salta lo que ya tenía aplicado', () => {
    const items = [tool(1, 'a.ts'), tool(2, 'b.ts')];
    const once = run(realClassroom(), { type: 'realFeed', now: T0, run: 'r1', items });
    expect(once.tasks[0]).toMatchObject({ progress: 0, files: ['a.ts', 'b.ts'] });
    expect(once.tasks[0]?.feed).toEqual({ run: 'r1', seq: 2 });
    // La ventana se recarga y le llega otra vez lo mismo, y algo nuevo.
    const again = run(once, {
      type: 'realFeed',
      now: T0,
      run: 'r1',
      items: [...items, tool(3, 'c.ts')],
    });
    expect(again.tasks[0]).toMatchObject({ progress: 0, files: ['a.ts', 'b.ts', 'c.ts'] });
  });

  it('tras reabrir la app los números vuelven a empezar y no se pierde nada', () => {
    const before = run(realClassroom(), {
      type: 'realFeed',
      now: T0,
      run: 'r1',
      items: [tool(5, 'a.ts')],
    });
    const after = run(before, { type: 'realFeed', now: T0, run: 'r2', items: [tool(1, 'b.ts')] });
    expect(after.tasks[0]?.files).toEqual(['a.ts', 'b.ts']);
  });

  it('un lote con el fin del turno entrega la tarea', () => {
    const state = run(realClassroom(), {
      type: 'realFeed',
      now: T0,
      run: 'r1',
      items: [tool(1, 'saludo.ts'), { seq: 2, taskId: 'T1', type: 'fin', result: ok }],
    });
    expect(state.tasks[0]?.status).toBe('en_revision');
  });

  it('un permiso repetido al recargar no se apunta dos veces', () => {
    const request = { tool: 'Bash', command: 'npm install zod', reason: 'pruebas', what: '' };
    const ask = { type: 'permiso' as const, taskId: 'T1', request };
    const state = run(
      realClassroom(),
      { type: 'realFeed', now: T0, run: 'r1', items: [{ ...ask, seq: 1 }] },
      // Otra apertura de la app con el mismo permiso aún delante.
      { type: 'realFeed', now: T0, run: 'r2', items: [{ ...ask, seq: 1 }] },
    );
    expect(state.tasks[0]?.permission).toMatchObject({ state: 'pendiente', live: true });
    expect(state.log.filter((l) => l.text.includes('npm install zod'))).toHaveLength(1);
  });

  it('un permiso que tu nivel aprueba no te pregunta', () => {
    const request = { tool: 'Bash', command: 'npm install zod', reason: 'pruebas', what: '' };
    const state = run(realClassroom(), {
      type: 'realFeed',
      now: T0,
      run: 'r1',
      items: [{ seq: 1, taskId: 'T1', type: 'permiso', request }],
      approved: { 1: 'nivel confiado' },
    });
    expect(state.tasks[0]?.permission?.state).not.toBe('pendiente');
  });

  it('al recargar solo la ventana, una tarea cuyo CLI sigue no se da por cortada', () => {
    const working = run(realClassroom(), {
      type: 'realActivity',
      now: T0,
      taskId: 'T1',
      event: { kind: 'sesion', sessionId: 'sesion-123' },
    });
    expect(interruptRealTasks(working, T0, new Set(['T1'])).tasks[0]?.interruption).toBeNull();
    expect(interruptRealTasks(working, T0).tasks[0]?.interruption).toBe('esperando');
  });
});
