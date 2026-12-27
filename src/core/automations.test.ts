import { describe, expect, it } from 'vitest';
import { createClassroom } from './classroom';
import { cronLabel, nextRun, parseCron, tooFrequent } from './cron';
import { reducer, type Action } from './engine';
import { fichaToInput, type Ficha } from './teacherBrain';
import type { ClassroomState } from './types';

/** Una fecha en tu hora local, como las piensa cron. */
const at = (y: number, m: number, d: number, h = 0, min = 0) =>
  new Date(y, m - 1, d, h, min).getTime();

const next = (expression: string, after: number) => {
  const cron = parseCron(expression);
  if (!cron) throw new Error(`no vale: ${expression}`);
  return nextRun(cron, after);
};

describe('horarios cron', () => {
  it('calcula la próxima vez en hora local', () => {
    // Martes 15 de diciembre de 2026, 17:00.
    const now = at(2026, 12, 15, 17, 0);
    expect(next('0 9 * * *', now)).toBe(at(2026, 12, 16, 9, 0));
    expect(next('30 8 * * 1-5', at(2026, 12, 18, 9))).toBe(at(2026, 12, 21, 8, 30)); // del viernes al lunes
    expect(next('0 9 * * 1', now)).toBe(at(2026, 12, 21, 9, 0));
    expect(next('0 9 * * 7', now)).toBe(at(2026, 12, 20, 9, 0)); // el 7 también es domingo
    expect(next('15 * * * *', now)).toBe(at(2026, 12, 15, 17, 15));
    expect(next('0 0 1 * *', now)).toBe(at(2027, 1, 1, 0, 0));
    expect(next('0 */6 * * *', now)).toBe(at(2026, 12, 15, 18, 0));
    // Justo a su hora no vuelve a tocar en el mismo minuto.
    expect(next('0 9 * * *', at(2026, 12, 16, 9, 0))).toBe(at(2026, 12, 17, 9, 0));
  });

  it('día del mes y de la semana fijados a la vez: vale cualquiera, como en cron', () => {
    expect(next('0 9 13 * 5', at(2026, 12, 1))).toBe(at(2026, 12, 4, 9)); // viernes 4
  });

  it('rechaza lo que no es cron y avisa de lo que no toca nunca o toca demasiado', () => {
    for (const bad of [
      '',
      '* * * *',
      '60 * * * *',
      '0 25 * * *',
      '*/0 * * * *',
      '0 9 * * 8',
      'a b c d e',
    ]) {
      expect(parseCron(bad)).toBeNull();
    }
    expect(next('0 9 31 2 *', at(2026, 1, 1))).toBeNull();
    const often = parseCron('*/10 * * * *');
    const hourly = parseCron('5 * * * *');
    if (!often || !hourly) throw new Error('debería valer');
    expect(tooFrequent(often, at(2026, 1, 1))).toBe(true);
    expect(tooFrequent(hourly, at(2026, 1, 1))).toBe(false);
  });

  it('dice el horario en palabras', () => {
    expect(cronLabel('0 9 * * *')).toBe('cada día a las 09:00');
    expect(cronLabel('30 8 * * 1-5')).toBe('de lunes a viernes a las 08:30');
    expect(cronLabel('0 9 * * 1')).toBe('cada lunes a las 09:00');
    expect(cronLabel('5 * * * *')).toBe('cada hora, en el minuto 05');
    expect(cronLabel('0 7 1 * *')).toBe('el día 1 de cada mes a las 07:00');
    expect(cronLabel('0 9,17 * * *')).toBe('cron «0 9,17 * * *»');
  });
});

// ---------------------------------------------------------------------------
// En el aula
// ---------------------------------------------------------------------------

const T0 = at(2026, 12, 15, 17, 0);

function run(state: ClassroomState, ...actions: Action[]): ClassroomState {
  return actions.reduce((s, action) => reducer(s, action), state);
}

const template = {
  title: 'Revisar dependencias',
  description: 'Mira si hay dependencias con avisos de seguridad y cuéntamelo.',
  budget: 'bajo',
  providerId: 'codex',
  assignedAgentId: null,
  zone: 'dependencias',
};

function withAutomation(cron = '0 9 * * *'): ClassroomState {
  return run(createClassroom(), { type: 'createAutomation', now: T0, input: template, cron });
}

describe('automatizaciones en el aula', () => {
  it('se crea con su próxima hora y, al llegar, apunta una tarea en la pizarra', () => {
    let state = withAutomation();
    expect(state.automations[0]).toMatchObject({
      id: 'A1',
      enabled: true,
      nextRunAt: at(2026, 12, 16, 9),
      runs: 0,
    });
    state = run(state, { type: 'tick', now: at(2026, 12, 16, 8, 59) });
    expect(state.tasks).toHaveLength(0);
    state = run(state, { type: 'tick', now: at(2026, 12, 16, 9, 0) + 500 });
    expect(state.tasks[0]).toMatchObject({ title: 'Revisar dependencias', automationId: 'A1' });
    expect(state.tasks[0]?.status).not.toBe('idea');
    expect(state.automations[0]).toMatchObject({
      runs: 1,
      lastTaskId: 'T1',
      nextRunAt: at(2026, 12, 17, 9),
    });
  });

  it('si la anterior sigue abierta, se salta esa vez; cerrada, vuelve a apuntar', () => {
    let state = run(withAutomation(), { type: 'tick', now: at(2026, 12, 16, 9) });
    state = run(state, { type: 'tick', now: at(2026, 12, 17, 9) });
    expect(state.tasks).toHaveLength(1);
    expect(state.automations[0]).toMatchObject({ skipped: 1, runs: 1 });
    state = {
      ...state,
      tasks: state.tasks.map((t) => ({ ...t, status: 'terminada' as const })),
    };
    state = run(state, { type: 'tick', now: at(2026, 12, 18, 9) });
    expect(state.tasks).toHaveLength(2);
  });

  it('con la app cerrada varios días, al volver apunta una sola tarea', () => {
    const state = run(withAutomation(), { type: 'tick', now: at(2026, 12, 20, 12) });
    expect(state.tasks).toHaveLength(1);
    expect(state.automations[0]?.nextRunAt).toBe(at(2026, 12, 21, 9));
  });

  it('se pausa, se reanuda contando desde ahora, se apunta ya y se borra', () => {
    let state = run(withAutomation(), {
      type: 'toggleAutomation',
      now: T0,
      automationId: 'A1',
      enabled: false,
    });
    state = run(state, { type: 'tick', now: at(2026, 12, 18, 9) });
    expect(state.tasks).toHaveLength(0);
    state = run(state, {
      type: 'toggleAutomation',
      now: at(2026, 12, 18, 10),
      automationId: 'A1',
      enabled: true,
    });
    expect(state.automations[0]?.nextRunAt).toBe(at(2026, 12, 19, 9));
    state = run(state, { type: 'runAutomation', now: at(2026, 12, 18, 11), automationId: 'A1' });
    expect(state.tasks).toHaveLength(1);
    state = run(state, { type: 'deleteAutomation', now: at(2026, 12, 18, 12), automationId: 'A1' });
    expect(state.automations).toEqual([]);
    expect(state.tasks).toHaveLength(1);
  });

  it('no admite horarios malos, demasiado seguidos ni fichas que no valen en el aula', () => {
    expect(withAutomation('*/5 * * * *').automations).toEqual([]);
    expect(withAutomation('nada').automations).toEqual([]);
    const state = run(createClassroom(), {
      type: 'createAutomation',
      now: T0,
      input: { ...template, assignedAgentId: 'nadie' },
      cron: '0 9 * * *',
    });
    expect(state.automations).toEqual([]);
  });
});

describe('la ficha de una automatización', () => {
  const ficha: Ficha = {
    title: 'Revisar dependencias',
    description: 'Mira si hay avisos de seguridad.',
    doneWhen: '',
    zone: 'dependencias',
    files: null,
    limits: '',
    budget: 'bajo',
    gate: false,
    dependsOn: ['T9'],
    providerId: 'codex',
    assignedAgentId: null,
    destination: 'automatizacion',
    scheduledAt: null,
    repeat: '0 9 * * 1',
  };

  it('vale sin dependencias y con un horario bueno', () => {
    const result = fichaToInput(createClassroom(), ficha, T0);
    expect(result.ok && result.input.dependsOn).toEqual([]);
    const bad = fichaToInput(createClassroom(), { ...ficha, repeat: '* * * * *' }, T0);
    expect(bad.ok).toBe(false);
    const none = fichaToInput(createClassroom(), { ...ficha, repeat: null }, T0);
    expect(!none.ok && none.errors).toContain('Falta el horario');
  });
});

it('edits future runs without changing existing tasks, including after reload', () => {
  const now = at(2026, 12, 16, 9, 0) + 500;
  const first = run(withAutomation(), { type: 'tick', now });
  const updated = run(
    JSON.parse(JSON.stringify(first)),
    {
      type: 'reschedule',
      automationId: 'A1',
      now,
      cron: '0 10 * * *',
      template: { ...template, title: 'Nuevas instrucciones' },
    },
    { type: 'tick', now: at(2026, 12, 16, 10, 1) },
  );
  expect(updated.automations[0]?.template.title).toBe('Nuevas instrucciones');
  expect(updated.tasks).toHaveLength(1);
  expect(updated.tasks[0]?.title).toBe(template.title);
  expect(updated.automations[0]?.skipped).toBe(1);
});
