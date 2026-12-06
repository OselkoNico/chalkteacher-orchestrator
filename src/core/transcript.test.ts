import { describe, expect, it } from 'vitest';
import { createDemoClassroom } from './demo';
import { reducer } from './engine';
import { answerStudent, studentTranscript, type TranscriptEntry } from './transcript';
import type { ClassroomState } from './types';

const T0 = 1_000_000;

function ticks(state: ClassroomState, count: number): ClassroomState {
  let s = state;
  for (let i = 1; i <= count; i++) s = reducer(s, { type: 'tick', now: T0 + i * 1000 });
  return s;
}

const tools = (entries: TranscriptEntry[], tool: string) =>
  entries.flatMap((e) => (e.kind === 'herramienta' && e.tool === tool ? [e.target] : []));

describe('transcripción del alumno', () => {
  it('un alumno sin tareas no tiene transcripción', () => {
    expect(studentTranscript(createDemoClassroom(T0), 'codex-2')).toEqual([]);
  });

  it('al empezar lee los archivos de su tarea', () => {
    const entries = studentTranscript(createDemoClassroom(T0), 'codex-1');
    expect(entries[0]).toMatchObject({ kind: 'mensaje' });
    expect(entries[0]?.kind === 'mensaje' && entries[0].text).toContain('Empiezo T1');
    expect(tools(entries, 'Leer')).toEqual([
      'src/portada/Hero.tsx',
      'src/portada/textos.ts',
      'src/portada/Hero.module.css',
    ]);
  });

  it('edita los archivos según avanza y termina con las pruebas', () => {
    const state = createDemoClassroom(T0);
    const half = studentTranscript(ticks(state, 5), 'codex-1'); // Capibara va por el 50 %.
    expect(tools(half, 'Editar')).toEqual(['src/portada/Hero.tsx', 'src/portada/textos.ts']);
    expect(tools(half, 'Terminal')).toEqual([]);

    const done = studentTranscript(ticks(state, 12), 'codex-1');
    expect(tools(done, 'Editar')).toHaveLength(3);
    expect(tools(done, 'Terminal')).toEqual(['npm test']);
    expect(done.at(-1)).toMatchObject({ kind: 'mensaje', key: 'T1-fin' });
  });

  it('las claves no se repiten', () => {
    const entries = studentTranscript(ticks(createDemoClassroom(T0), 12), 'codex-1');
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
  });
});

describe('hablar con un alumno', () => {
  it('trabajando, lo tiene en cuenta para su tarea', () => {
    const reply = answerStudent(createDemoClassroom(T0), 'codex-1', 'usa frases cortas');
    expect(reply).toContain('lo tengo en cuenta para T1');
    expect(reply).toContain('src/portada/Hero.tsx');
  });

  it('libre, manda las tareas nuevas al profesor', () => {
    expect(answerStudent(createDemoClassroom(T0), 'codex-2', 'hola')).toContain(
      'pídesela al profesor',
    );
  });

  it('no inventa alumnos', () => {
    expect(answerStudent(createDemoClassroom(T0), 'nadie', 'hola')).toContain('ya no está');
  });
});
