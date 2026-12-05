import { describe, expect, it } from 'vitest';
import { createDemoClassroom } from './demo';
import { reducer, touchedFiles } from './engine';
import { answerTeacher } from './teacherBot';
import type { ClassroomState, Task } from './types';

const T0 = 1_000_000;

function ticks(state: ClassroomState, count: number): ClassroomState {
  let s = state;
  for (let i = 1; i <= count; i++) s = reducer(s, { type: 'tick', now: T0 + i * 1000 });
  return s;
}

describe('profesor simulado', () => {
  it('saluda y explica qué entiende', () => {
    const answer = answerTeacher(createDemoClassroom(T0), 'Hola');
    expect(answer.reply).toContain('¿Cómo va?');
    expect(answer.command).toBeUndefined();
  });

  it('resume qué hace cada alumno', () => {
    const answer = answerTeacher(createDemoClassroom(T0), '¿Cómo va?');
    expect(answer.reply).toContain('Zorro: T2');
    expect(answer.reply).toContain('Tortuga: T1');
    expect(answer.reply).toContain('Pingüino: libre');
    expect(answer.reply).toContain('Esperando: T3');
  });

  it('convierte «nueva tarea» en una orden con IA y zona', () => {
    const answer = answerTeacher(
      createDemoClassroom(T0),
      'Nueva tarea: arreglar el login para Claude en login',
    );
    expect(answer.command).toEqual({
      type: 'createTask',
      input: expect.objectContaining({
        title: 'arreglar el login',
        providerId: 'claude',
        assignedAgentId: null,
        zone: 'login',
      }),
    });
  });

  it('puede asignar la tarea a un alumno por su nombre', () => {
    const answer = answerTeacher(createDemoClassroom(T0), 'tarea: pulir textos para Pingüino');
    expect(answer.command).toEqual({
      type: 'createTask',
      input: expect.objectContaining({ providerId: 'codex', assignedAgentId: 'codex-2' }),
    });
  });

  it('la orden de crear pasa por el motor y aparece en la pizarra', () => {
    const state = createDemoClassroom(T0);
    const answer = answerTeacher(state, 'nueva tarea: tests del login en login');
    if (answer.command?.type !== 'createTask') throw new Error('Esperaba una orden');
    const next = reducer(state, { type: 'createTask', now: T0, input: answer.command.input });
    expect(next.tasks.at(-1)).toMatchObject({ id: 'T6', title: 'tests del login', zone: 'login' });
  });

  it('no apunta tareas con título demasiado corto', () => {
    const answer = answerTeacher(createDemoClassroom(T0), 'nueva tarea: x');
    expect(answer.command).toBeUndefined();
    expect(answer.reply).toContain('No puedo apuntarla');
  });

  it('solo aprueba tareas en revisión', () => {
    const state = createDemoClassroom(T0);
    expect(answerTeacher(state, 'aprueba T1').command).toBeUndefined();
    expect(answerTeacher(state, 'aprueba T99').reply).toContain('No encuentro T99');

    const later = ticks(state, 12); // Tortuga avanza 10 por tic: entrega T1.
    expect(answerTeacher(later, 'Aprueba T1').command).toEqual({ type: 'approve', taskId: 'T1' });
  });

  it('activa ideas y nada más', () => {
    const state = createDemoClassroom(T0);
    expect(answerTeacher(state, 'activa T4').command).toEqual({
      type: 'activateIdea',
      taskId: 'T4',
    });
    expect(answerTeacher(state, 'activa T1').command).toBeUndefined();
  });

  it('dice qué archivos se están tocando', () => {
    const answer = answerTeacher(createDemoClassroom(T0), '¿Qué archivos tocan?');
    expect(answer.reply).toContain('src/portada/Hero.tsx');
  });

  it('si no entiende, lo dice sin dar órdenes', () => {
    const answer = answerTeacher(createDemoClassroom(T0), 'cántame algo');
    expect(answer.reply).toContain('No te he entendido');
    expect(answer.command).toBeUndefined();
  });
});

describe('archivos tocados', () => {
  const base: Task = {
    id: 'T1',
    title: 'x',
    providerId: 'codex',
    assignedAgentId: null,
    agentId: 'codex-1',
    status: 'en_marcha',
    dependsOn: [],
    zone: 'z',
    files: ['a.ts', 'b.ts', 'c.ts', 'd.ts'],
    scheduledAt: null,
    progress: 0,
    branch: null,
    waitingReason: null,
    createdAt: T0,
  };

  it('va tocando archivos según avanza', () => {
    expect(touchedFiles(base)).toEqual(['a.ts']);
    expect(touchedFiles({ ...base, progress: 50 })).toEqual(['a.ts', 'b.ts']);
    expect(touchedFiles({ ...base, status: 'en_revision', progress: 100 })).toHaveLength(4);
    expect(touchedFiles({ ...base, status: 'lista' })).toEqual([]);
  });
});
