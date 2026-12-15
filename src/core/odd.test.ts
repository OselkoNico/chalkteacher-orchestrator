import { describe, expect, it } from 'vitest';
import { sampleClassroom } from './fixtures/classroom';
import { reducer } from './engine';
import { buildPrompt } from './live';
import {
  detectTestCommand,
  isLongTask,
  literalRequest,
  notesPath,
  quoted,
  taskNotes,
  TESTS_RULE_FALLBACK,
  withTestsFirst,
} from './odd';
import { restartPrompt } from './permissions';
import { fichaToInput, teacherSystemPrompt, type Ficha } from './teacherBrain';

const T0 = new Date('2026-12-09T10:00:00').getTime();

const ficha: Ficha = {
  title: 'Mensaje de error del login',
  description: 'En src/login.ts, en validar().',
  doneWhen: 'La prueba del login pasa',
  zone: 'login',
  files: null,
  limits: '',
  budget: 'bajo',
  gate: false,
  dependsOn: [],
  providerId: 'claude',
  assignedAgentId: null,
  destination: 'pizarra',
  scheduledAt: null,
  repeat: null,
};

function taskFrom(request: string | null, budget: Ficha['budget'] = 'bajo') {
  const state = sampleClassroom(T0);
  const result = fichaToInput(state, { ...ficha, budget }, T0, request);
  if (!result.ok) throw new Error(result.errors.join('; '));
  const next = reducer(state, { type: 'createTask', now: T0, input: result.input });
  const task = next.tasks.at(-1);
  if (!task) throw new Error('No se creó la tarea');
  return task;
}

describe('ODD: tus palabras literales', () => {
  it('junta tus mensajes tal cual, sin tocar nada', () => {
    expect(literalRequest([' Que diga «Contraseña incorrecta» ', '', 'y en rojo'])).toBe(
      'Que diga «Contraseña incorrecta»\n\ny en rojo',
    );
    expect(literalRequest([])).toBeNull();
  });

  it('si no cabe, guarda lo que pediste y lo último, marcando el corte', () => {
    const first = 'Lo que pido de verdad';
    const text = literalRequest([first, 'a'.repeat(50), 'b'.repeat(50), 'última'], 100);
    expect(text?.startsWith(first)).toBe(true);
    expect(text).toContain('[…]');
    expect(text?.endsWith('última')).toBe(true);
    expect(text?.length).toBeLessThanOrEqual(100);
  });

  it('llega literal al encargo del alumno, como cita', () => {
    const task = taskFrom('Que diga «Contraseña incorrecta»\nsin punto final');
    expect(task.request).toBe('Que diga «Contraseña incorrecta»\nsin punto final');
    const prompt = buildPrompt(task);
    expect(prompt).toContain('Lo que pidió la persona, literal:');
    expect(prompt).toContain('> Que diga «Contraseña incorrecta»\n> sin punto final');
    expect(quoted('a\n\nb')).toBe('> a\n>\n> b');
  });

  it('una tarea sin chat (formulario) no lleva cita', () => {
    const task = taskFrom(null);
    expect(task.request).toBeNull();
    expect(buildPrompt(task)).not.toContain('literal');
  });

  it('con tus palabras basta aunque el profesor no repita nada en la descripción', () => {
    const state = sampleClassroom(T0);
    expect(fichaToInput(state, { ...ficha, description: '' }, T0, 'Haz X').ok).toBe(true);
    expect(fichaToInput(state, { ...ficha, description: '' }, T0, null).ok).toBe(false);
  });
});

describe('ODD: tareas largas', () => {
  it('largas por esfuerzo alto o requisitos largos, nunca por número de archivos', () => {
    expect(isLongTask({ budget: 'alto', request: null })).toBe(true);
    expect(isLongTask({ budget: 'bajo', request: 'x'.repeat(1300) })).toBe(true);
    expect(isLongTask({ budget: 'medio', request: 'corta' })).toBe(false);
  });

  it('el encargo de una larga señala su ficha; el de una corta no', () => {
    const long = taskFrom('Rehaz el login entero', 'alto');
    expect(buildPrompt(long)).toContain(`tu ficha está en ${notesPath(long.id)}`);
    expect(buildPrompt(taskFrom('Cambia una palabra'))).not.toContain('.chalkteacher');
  });

  it('la ficha lleva tu petición literal y huecos para lo hecho y lo que falta', () => {
    const notes = taskNotes(taskFrom('Rehaz el login entero', 'alto'));
    expect(notes).toContain('## Petición literal\n\n> Rehaz el login entero');
    expect(notes).toContain('## Hecho');
    expect(notes).toContain('## Falta / siguiente paso');
  });

  it('al reanudar tras cerrarse la app, primero lee su ficha', () => {
    expect(restartPrompt('.chalkteacher/T3.md')).toContain('Lee primero tu ficha');
    expect(restartPrompt()).not.toContain('ficha');
  });
});

describe('ODD: prueba primero', () => {
  it('ve las pruebas por el script test o los archivos típicos', () => {
    expect(detectTestCommand('{"scripts":{"test":"vitest run"}}', [])).toBe('npm test');
    expect(
      detectTestCommand('{"scripts":{"test":"echo \\"Error: no test specified\\" && exit 1"}}', []),
    ).toBeNull();
    expect(detectTestCommand('no es json', ['vitest.config.ts'])).toBe('npx vitest run');
    expect(detectTestCommand(null, ['pytest.ini'])).toBe('pytest');
    expect(detectTestCommand(null, ['go.mod'])).toBe('go test ./...');
    expect(detectTestCommand(null, ['README.md'])).toBeNull();
  });

  it('con pruebas, el encargo cambia a «prueba primero»; sin ellas, queda la regla general', () => {
    const prompt = buildPrompt(taskFrom('Haz X'));
    expect(prompt).toContain(TESTS_RULE_FALLBACK);
    const first = withTestsFirst(prompt, 'npm test');
    expect(first).not.toContain(TESTS_RULE_FALLBACK);
    expect(first).toContain('Este proyecto tiene pruebas (npm test)');
    expect(first).toContain('comprueba que falla');
    expect(withTestsFirst(prompt, null)).toBe(prompt);
  });
});

describe('ODD: cuándo delega el profesor', () => {
  const prompt = teacherSystemPrompt('Búho');
  it('lo pequeño y entendido no se delega, y partir necesita motivo', () => {
    expect(prompt).toContain('no merece alumno');
    expect(prompt).toContain('nunca es motivo para partir');
    expect(prompt).toContain('partes independientes');
  });
  it('no resume tus palabras: la app las adjunta literales', () => {
    expect(prompt).toContain('literales');
    expect(prompt).toContain('no los repitas ni los resumas');
  });
});
