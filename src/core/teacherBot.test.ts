import { describe, expect, it } from 'vitest';
import { createDemoClassroom } from './demo';
import { reducer, touchedFiles } from './engine';
import { answerTeacher, type TaskDraft } from './teacherBot';
import type { ClassroomState, Task } from './types';

const T0 = 1_000_000;

function ticks(state: ClassroomState, count: number): ClassroomState {
  let s = state;
  for (let i = 1; i <= count; i++) s = reducer(s, { type: 'tick', now: T0 + i * 1000 });
  return s;
}

/** Manda varios mensajes seguidos al profesor y devuelve la última respuesta. */
function talk(state: ClassroomState, messages: string[]) {
  let draft: TaskDraft | undefined;
  let answer = answerTeacher(state, '');
  for (const message of messages) {
    answer = answerTeacher(state, message, draft);
    draft = answer.draft;
  }
  return answer;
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
    expect(answer.reply).toContain('Capibara: T1');
    expect(answer.reply).toContain('Mapache: libre');
    expect(answer.reply).toContain('Esperando: T3');
  });

  it('construye la ficha conversando y la confirma antes de apuntarla', () => {
    const state = createDemoClassroom(T0);
    const steps: [string, string][] = [
      ['Nueva tarea', '¿Cómo la llamamos?'],
      ['Arreglar el login', '¿Qué hay que hacer exactamente?'],
      ['Que el botón de entrar funcione con Enter y avise si falla.', '¿Cómo sabremos'],
      ['Las pruebas del login pasan.', '¿Quién la hace'],
      ['en login para Claude', '¿Qué archivos puede tocar?'],
      ['src/login/Login.tsx, src/login/login.test.ts', '¿Hay algo que no deba hacer?'],
      ['No añadir dependencias', '¿Con cuánto esfuerzo?'],
      ['poco', '¿La apunto en la pizarra?'],
    ];
    let draft: TaskDraft | undefined;
    for (const [message, expected] of steps) {
      const answer = answerTeacher(state, message, draft);
      expect(answer.reply).toContain(expected);
      expect(answer.command).toBeUndefined();
      draft = answer.draft;
    }
    expect(draft?.step).toBe('confirmar');

    const last = answerTeacher(state, 'sí', draft);
    expect(last.draft).toBeUndefined();
    expect(last.command).toEqual({
      type: 'createTask',
      input: expect.objectContaining({
        title: 'Arreglar el login',
        description: 'Que el botón de entrar funcione con Enter y avise si falla.',
        doneWhen: 'Las pruebas del login pasan.',
        providerId: 'claude',
        assignedAgentId: null,
        zone: 'login',
        files: ['src/login/Login.tsx', 'src/login/login.test.ts'],
        limits: 'No añadir dependencias',
        budget: 'bajo',
      }),
    });
  });

  it('la ficha resume todo antes de confirmar', () => {
    const answer = talk(createDemoClassroom(T0), [
      'nueva tarea: pulir textos para Mapache en portada',
      'Revisar faltas y acortar frases largas.',
      'da igual',
      'los que hagan falta',
      'nada',
      'normal',
    ]);
    expect(answer.reply).toContain('• Para: Mapache, zona «portada»');
    expect(answer.reply).toContain('• Archivos: los que hagan falta en la zona');
    expect(answer.reply).toContain('• Límites: ninguno');
    expect(answer.reply).toContain('• Esfuerzo: normal');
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

  it('rechaza rutas raras y presupuestos que no entiende', () => {
    const state = createDemoClassroom(T0);
    const files = talk(state, [
      'nueva tarea: limpiar estilos',
      'Quitar las clases CSS que ya no se usan.',
      'El CSS compila.',
      'da igual',
      '../../etc/passwd; rm',
    ]);
    expect(files.reply).toContain('No reconozco esas rutas');
    expect(files.draft?.step).toBe('archivos');

    const budget = talk(state, [
      'nueva tarea: limpiar estilos',
      'Quitar las clases CSS que ya no se usan.',
      'El CSS compila.',
      'da igual',
      'todos',
      'nada',
      'un montón de euros',
    ]);
    expect(budget.draft?.step).toBe('presupuesto');
  });

  it('no apunta nada sin un «sí»', () => {
    const steps = [
      'nueva tarea: limpiar estilos',
      'Quitar las clases CSS que ya no se usan.',
      'El CSS compila.',
      'da igual',
      'todos',
      'nada',
      'mucho',
      'espera',
    ];
    const answer = talk(createDemoClassroom(T0), steps);
    expect(answer.command).toBeUndefined();
    expect(answer.draft?.step).toBe('confirmar');
  });

  it('la tarea creada pasa por el motor con toda la ficha', () => {
    const state = createDemoClassroom(T0);
    const answer = talk(state, [
      'nueva tarea: tests del login para Codex en login',
      'Cubrir el caso de contraseña vacía y la incorrecta.',
      'Las dos pruebas nuevas pasan.',
      'src/login/login.test.ts',
      'No tocar el componente',
      'mucho',
      'sí',
    ]);
    if (answer.command?.type !== 'createTask') throw new Error('Esperaba una orden');
    const next = reducer(state, { type: 'createTask', now: T0, input: answer.command.input });
    expect(next.tasks.at(-1)).toMatchObject({
      id: 'T6',
      title: 'tests del login',
      description: 'Cubrir el caso de contraseña vacía y la incorrecta.',
      doneWhen: 'Las dos pruebas nuevas pasan.',
      zone: 'login',
      files: ['src/login/login.test.ts'],
      limits: 'No tocar el componente',
      budget: 'alto',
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

    const later = ticks(state, 12); // Capibara avanza 10 por tic: entrega T1.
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
    request: null,
    doneWhen: '',
    limits: '',
    budget: 'medio',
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
    real: false,
    usage: null,
    changes: [],
    summary: null,
    model: null,
    archived: false,
    sessionId: null,
    permission: null,
    usageBefore: null,
    denied: null,
    discarded: false,
    resumes: 0,
    failure: null,
    attempts: 1,
    changesRequested: null,
    interruption: null,
    checks: [],
    phase: null,
  };

  it('va tocando archivos según avanza', () => {
    expect(touchedFiles(base)).toEqual(['a.ts']);
    expect(touchedFiles({ ...base, progress: 50 })).toEqual(['a.ts', 'b.ts']);
    expect(touchedFiles({ ...base, status: 'en_revision', progress: 100 })).toHaveLength(4);
    expect(touchedFiles({ ...base, status: 'lista' })).toEqual([]);
  });
});
