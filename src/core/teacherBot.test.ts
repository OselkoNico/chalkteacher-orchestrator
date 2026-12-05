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

  it('construye la tarea conversando: título, descripción y reparto', () => {
    const state = createDemoClassroom(T0);
    const first = answerTeacher(state, 'Nueva tarea');
    expect(first.reply).toContain('¿Cómo la llamamos?');
    expect(first.command).toBeUndefined();

    const second = answerTeacher(state, 'Arreglar el login', first.draft);
    expect(second.reply).toContain('¿Qué hay que hacer exactamente?');

    const third = answerTeacher(
      state,
      'Que el botón de entrar funcione con Enter y muestre el error si falla.',
      second.draft,
    );
    expect(third.reply).toContain('¿Cómo sabremos que está terminada?');

    const fourth = answerTeacher(state, 'Las pruebas del login pasan.', third.draft);
    expect(fourth.reply).toContain('¿Quién la hace');
    expect(fourth.command).toBeUndefined();

    const last = answerTeacher(state, 'en login para Claude', fourth.draft);
    expect(last.draft).toBeUndefined();
    expect(last.command).toEqual({
      type: 'createTask',
      input: expect.objectContaining({
        title: 'Arreglar el login',
        description: 'Que el botón de entrar funcione con Enter y muestre el error si falla.',
        doneWhen: 'Las pruebas del login pasan.',
        providerId: 'claude',
        assignedAgentId: null,
        zone: 'login',
      }),
    });
  });

  it('si el título ya dice quién y dónde, solo falta la descripción', () => {
    const state = createDemoClassroom(T0);
    const first = answerTeacher(state, 'nueva tarea: pulir textos para Pingüino en portada');
    const second = answerTeacher(state, 'Revisar faltas y acortar frases largas.', first.draft);
    const last = answerTeacher(state, 'da igual', second.draft);
    expect(last.command).toEqual({
      type: 'createTask',
      input: expect.objectContaining({
        title: 'pulir textos',
        providerId: 'codex',
        assignedAgentId: 'codex-2',
        zone: 'portada',
      }),
    });
  });

  it('pide más detalle si la descripción es muy corta y deja cancelar', () => {
    const state = createDemoClassroom(T0);
    const first = answerTeacher(state, 'nueva tarea: tests del login');
    const short = answerTeacher(state, 'tests', first.draft);
    expect(short.reply).toContain('Cuéntame un poco más');
    expect(short.draft?.step).toBe('descripcion');

    const cancel = answerTeacher(state, 'cancela', short.draft);
    expect(cancel.draft).toBeUndefined();
    expect(cancel.command).toBeUndefined();
  });

  it('«da igual» deja la tarea para el primero libre de Codex', () => {
    const state = createDemoClassroom(T0);
    let answer = answerTeacher(state, 'nueva tarea: limpiar estilos');
    answer = answerTeacher(state, 'Quitar las clases CSS que ya no se usan.', answer.draft);
    answer = answerTeacher(state, 'El CSS compila y la app se ve igual.', answer.draft);
    answer = answerTeacher(state, 'da igual', answer.draft);
    expect(answer.command).toEqual({
      type: 'createTask',
      input: expect.objectContaining({ providerId: 'codex', zone: 'general' }),
    });
  });

  it('la tarea creada pasa por el motor con su descripción', () => {
    const state = createDemoClassroom(T0);
    let answer = answerTeacher(state, 'nueva tarea: tests del login para Codex en login');
    answer = answerTeacher(
      state,
      'Cubrir el caso de contraseña vacía y la incorrecta.',
      answer.draft,
    );
    answer = answerTeacher(state, 'Las dos pruebas nuevas pasan.', answer.draft);
    if (answer.command?.type !== 'createTask') throw new Error('Esperaba una orden');
    const next = reducer(state, { type: 'createTask', now: T0, input: answer.command.input });
    expect(next.tasks.at(-1)).toMatchObject({
      id: 'T6',
      title: 'tests del login',
      description: 'Cubrir el caso de contraseña vacía y la incorrecta.',
      doneWhen: 'Las dos pruebas nuevas pasan.',
      zone: 'login',
    });
  });

  it('no acepta títulos demasiado cortos', () => {
    const answer = answerTeacher(createDemoClassroom(T0), 'nueva tarea: x');
    expect(answer.reply).toContain('título algo más largo');
    expect(answer.draft?.step).toBe('titulo');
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
    description: '',
    doneWhen: '',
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
