import { describe, expect, it } from 'vitest';
import { extractGate, GATE_TOOL, insteadPrompt, resumePrompt } from './permissions';
import { autoDecision, noteApproval } from './policy';
import { createClassroom } from './classroom';
import { reducer } from './engine';
import { buildPrompt } from './live';

describe('puertas de decisión', () => {
  it('reconoce la marca del plan y la quita del resumen', () => {
    const found = extractGate('1. Tocar login.ts\n2. Probar con Enter\nPLAN LISTO');
    expect(found.summary).toBe('1. Tocar login.ts\n2. Probar con Enter');
    expect(found.request?.tool).toBe(GATE_TOOL);
    expect(extractGate('He terminado.').request).toBeNull();
  });

  it('ningún nivel ni regla la aprueba solo, ni crea reglas', () => {
    const request = extractGate('PLAN LISTO').request;
    if (!request) throw new Error('sin puerta');
    const policy = { ...createClassroom().permissions, level: 'confiado' as const };
    expect(autoDecision(policy, request)).toBeNull();
    expect(noteApproval(policy, request)).toBe(policy);
  });

  it('al seguir le dice que lo haga; al cambiarlo, que lo rehaga sin tocar nada', () => {
    const request = extractGate('PLAN LISTO').request;
    if (!request) throw new Error('sin puerta');
    expect(resumePrompt(request)).toContain('aprueba tu plan');
    expect(insteadPrompt(request, 'usa un hook')).toContain('PLAN LISTO');
  });

  it('el encargo lleva la puerta mientras está cerrada', () => {
    const state = reducer(createClassroom(), {
      type: 'createTask',
      now: 1,
      input: {
        title: 'login con Enter',
        gate: true,
        providerId: 'codex',
        assignedAgentId: null,
        dependsOn: [],
        zone: 'login',
        start: 'idea',
        scheduledAt: null,
      },
    });
    const task = state.tasks[0];
    if (!task) throw new Error('sin tarea');
    expect(task.gate).toBe('cerrada');
    expect(buildPrompt(task)).toContain('PLAN LISTO');
    expect(buildPrompt(task)).toContain('Un solo plan, sin preguntas');
    expect(buildPrompt({ ...task, gate: 'abierta' })).not.toContain('PLAN LISTO');
  });

  it('al parar en la puerta no cuenta como permiso denegado', () => {
    let state = reducer(createClassroom(), {
      type: 'createTask',
      now: 1,
      input: {
        title: 'login con Enter',
        gate: true,
        providerId: 'codex',
        assignedAgentId: null,
        dependsOn: [],
        zone: 'login',
        start: 'ahora',
        scheduledAt: null,
      },
    });
    const task = state.tasks[0];
    if (!task) throw new Error('sin tarea');
    state = {
      ...state,
      tasks: [
        {
          ...task,
          status: 'en_marcha',
          permission: {
            ...(extractGate('PLAN LISTO').request as NonNullable<
              ReturnType<typeof extractGate>['request']
            >),
            state: 'pendiente',
            live: false,
            instruction: null,
          },
        },
      ],
    };
    state = reducer(state, { type: 'answerPermission', now: 2, taskId: 'T1', allow: false });
    expect(state.tasks[0]?.denied).toBeNull();
    expect(state.tasks[0]?.failure).toContain('puerta del plan');
  });
});
