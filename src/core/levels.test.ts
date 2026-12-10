import { describe, expect, it } from 'vitest';
import { createClassroom } from './classroom';
import {
  DEFAULT_LEVELS,
  LevelTableSchema,
  parseLevels,
  planLabel,
  resolveLevel,
  taskPlan,
  withLevel,
} from './levels';
import { fichaPlan, type Ficha } from './teacherBrain';
import { launchPlan } from '../useRealAgents';

const table = withLevel(
  withLevel(DEFAULT_LEVELS, 'claude', 'alto', { model: 'opus', effort: 'alta' }),
  'claude',
  'bajo',
  { model: 'haiku' },
);

describe('modelo y esfuerzo por nivel', () => {
  it('de serie usa el modelo de tu CLI y solo cambia el esfuerzo (como antes)', () => {
    expect(resolveLevel(DEFAULT_LEVELS, 'codex', 'bajo')).toEqual({ model: null, effort: 'baja' });
    expect(resolveLevel(DEFAULT_LEVELS, 'claude', 'medio')).toEqual({
      model: null,
      effort: 'media',
    });
    expect(resolveLevel(DEFAULT_LEVELS, 'codex', 'alto')).toEqual({ model: null, effort: 'alta' });
  });

  it('cambiar una casilla no toca las demás ni la tabla original', () => {
    expect(resolveLevel(table, 'claude', 'alto')).toEqual({ model: 'opus', effort: 'alta' });
    expect(resolveLevel(table, 'claude', 'bajo')).toEqual({ model: 'haiku', effort: 'baja' });
    expect(resolveLevel(table, 'codex', 'alto')).toEqual({ model: null, effort: 'alta' });
    expect(DEFAULT_LEVELS.claude.alto.model).toBeNull();
  });

  it('una tabla guardada rota o ausente vuelve a la de serie, sin romper el arranque', () => {
    expect(parseLevels(null)).toEqual(DEFAULT_LEVELS);
    expect(parseLevels('{no es json')).toEqual(DEFAULT_LEVELS);
    expect(parseLevels(JSON.stringify({ codex: {} }))).toEqual(DEFAULT_LEVELS);
    expect(parseLevels(JSON.stringify(table))).toEqual(table);
  });

  it('un modelo con espacios, comillas u opciones no se acepta (va como argumento del CLI)', () => {
    for (const bad of ['gpt 5', 'x" --yolo', '--model', '', 'a;rm -rf']) {
      expect(
        LevelTableSchema.safeParse(withLevel(table, 'codex', 'bajo', { model: bad })).success,
      ).toBe(false);
    }
    for (const good of ['opus', 'gpt-6.2-sol', 'claude-opus-5-5[1m]']) {
      expect(
        LevelTableSchema.safeParse(withLevel(table, 'codex', 'bajo', { model: good })).success,
      ).toBe(true);
    }
  });

  it('una tarea lanzada enseña lo que usó; sin lanzar, lo que dice hoy la tabla', () => {
    const task = { budget: 'alto' as const, providerId: 'claude', plan: null };
    expect(taskPlan(task, table)).toEqual({ model: 'opus', effort: 'alta' });
    const launched = { ...task, plan: { model: 'sonnet', effort: 'media' as const } };
    expect(taskPlan(launched, table)).toEqual({ model: 'sonnet', effort: 'media' });
  });

  it('al seguir una sesión usa lo de su lanzamiento aunque cambies la tabla', () => {
    const plan = { model: 'sonnet', effort: 'media' as const };
    expect(launchPlan({ budget: 'alto', sessionId: null, plan: null }, table, 'claude')).toEqual({
      model: 'opus',
      effort: 'alta',
    });
    expect(launchPlan({ budget: 'alto', sessionId: 'sesion-1', plan }, table, 'claude')).toEqual(
      plan,
    );
    // Empezar de cero borra la sesión: vuelve a mirar la tabla.
    expect(launchPlan({ budget: 'alto', sessionId: null, plan }, table, 'claude')).toEqual({
      model: 'opus',
      effort: 'alta',
    });
  });

  it('la ficha dice nivel, modelo y esfuerzo', () => {
    expect(planLabel('alto', { model: 'opus', effort: 'alta' })).toBe(
      'alto · opus · esfuerzo alto',
    );
    expect(planLabel('bajo', { model: null, effort: 'baja' }, 'gpt-6.2-sol')).toBe(
      'bajo · gpt-6.2-sol · esfuerzo bajo',
    );
    const state = createClassroom();
    const ficha = { budget: 'alto', providerId: 'claude', assignedAgentId: null } as Ficha;
    expect(fichaPlan(state, ficha, table)).toBe('alto · opus · esfuerzo alto');
    // Si da igual qué IA la coja, el nivel de cada una.
    const any = fichaPlan(state, { ...ficha, providerId: null }, table, (p) =>
      p === 'codex' ? 'gpt-6.2-sol' : null,
    );
    expect(any).toContain('gpt-6.2-sol, esfuerzo alto');
    expect(any).toContain('opus, esfuerzo alto');
  });
});
