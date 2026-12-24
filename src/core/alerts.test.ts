import { describe, expect, it } from 'vitest';
import { alertBody, AlertRequestSchema, createAlerts, type AlertRequest } from './alerts';
import { createClassroom } from './classroom';
import { reducer } from './engine';
import type { ClassroomState, Task } from './types';

const ES: AlertRequest = { kinds: ['permiso', 'revision'], language: 'es' };

/** Un aula con una tarea, T1, en el estado que se pida. */
function room(change: Partial<Task>): ClassroomState {
  const state = reducer(createClassroom(), {
    type: 'createTask',
    now: 1,
    input: {
      title: 'Cambiar el saludo',
      providerId: 'codex',
      assignedAgentId: null,
      dependsOn: [],
      zone: 'portada',
      start: 'idea',
      scheduledAt: null,
    },
  });
  Object.assign(state.tasks[0] ?? {}, { attempts: 1 }, change);
  return state;
}

const working = room({ status: 'en_marcha' });
const delivered = room({ status: 'en_revision' });
const asking = room({
  status: 'en_marcha',
  permission: {
    tool: 'Bash',
    command: 'curl https://ejemplo.test/secreto',
    reason: 'Motivo privado',
    what: 'Bajar un archivo',
    state: 'pendiente',
  } as Task['permission'],
});

describe('avisos de escritorio', () => {
  it('dicen qué pasa y en qué tarea, en el idioma de la app', () => {
    const es = createAlerts();
    es('/p', working, () => working, ES);
    expect(es('/p', delivered, () => null, ES)).toEqual([
      {
        key: 'revision:T1:1',
        title: 'Entrega lista para revisar',
        body: 'T1 · Cambiar el saludo',
      },
    ]);
    const en = createAlerts();
    en('/p', working, () => working, { ...ES, language: 'en' });
    expect(en('/p', asking, () => null, { ...ES, language: 'en' })).toMatchObject([
      { title: 'Asks for permission', body: 'T1 · Cambiar el saludo' },
    ]);
  });

  it('no enseñan la orden ni el motivo del permiso', () => {
    const alerts = createAlerts();
    alerts('/p', working, () => working, ES);
    const [alert] = alerts('/p', asking, () => null, ES);
    expect(alert?.title).toBe('Pide permiso');
    expect(`${alert?.title} ${alert?.body}`).not.toMatch(/curl|secreto|privado|Bajar/);
  });

  it('al abrir la app no salta lo que ya estaba pendiente', () => {
    expect(createAlerts()('/p', delivered, () => delivered, ES)).toEqual([]);
    // Un aula nueva, o que no se ha podido leer, tampoco suelta una ráfaga.
    expect(createAlerts()('/p', delivered, () => null, ES)).toEqual([]);
  });

  it('no repiten una entrega ya avisada, ni al volver de la papelera ni de otro proyecto', () => {
    const alerts = createAlerts();
    alerts('/p', working, () => working, ES);
    expect(alerts('/p', delivered, () => null, ES)).toHaveLength(1);
    expect(alerts('/p', delivered, () => null, ES)).toEqual([]);
    alerts('/p', room({ status: 'en_revision', discarded: true }), () => null, ES);
    alerts('/otro', working, () => working, ES);
    expect(alerts('/p', delivered, () => null, ES)).toEqual([]);
    // Un intento nuevo es una entrega nueva.
    const again = room({ status: 'en_revision', attempts: 2 });
    expect(alerts('/p', again, () => null, ES)).toHaveLength(1);
  });

  it('si pide lo mismo después de contestarle, vuelve a avisar', () => {
    const alerts = createAlerts();
    alerts('/p', working, () => working, ES);
    expect(alerts('/p', asking, () => null, ES)).toHaveLength(1);
    alerts('/p', working, () => null, ES);
    expect(alerts('/p', asking, () => null, ES)).toHaveLength(1);
  });

  it('lo que pasa en horas de silencio no suena después', () => {
    const alerts = createAlerts();
    alerts('/p', working, () => working, ES);
    expect(alerts('/p', delivered, () => null, { ...ES, kinds: [] })).toEqual([]);
    expect(alerts('/p', delivered, () => null, ES)).toEqual([]);
  });

  it('el cuerpo cabe en una línea', () => {
    expect(alertBody('T4', 'Una\ntarea   con saltos')).toBe('T4 · Una tarea con saltos');
    const long = alertBody('T4', 'palabra '.repeat(40));
    expect(Array.from(long).length).toBeLessThanOrEqual(90);
    expect(long.endsWith('…')).toBe(true);
  });

  it('solo se aceptan avisos e idiomas conocidos', () => {
    expect(AlertRequestSchema.safeParse(ES).success).toBe(true);
    expect(AlertRequestSchema.safeParse({ ...ES, language: 'fr' }).success).toBe(false);
    expect(AlertRequestSchema.safeParse({ ...ES, kinds: ['otro'] }).success).toBe(false);
  });
});
