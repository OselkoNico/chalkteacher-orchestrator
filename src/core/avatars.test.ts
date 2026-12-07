import { describe, expect, it } from 'vitest';
import { STUDENT_CATALOG, nextStudentAnimal } from './avatars';
import { createDemoClassroom } from './demo';
import { reducer } from './engine';
import { TEACHER_ANIMALS } from './teacherBrain';
import { ClassroomStateSchema } from './types';

const T0 = 1_000_000;
/** Los retratos que hay en el repositorio, como «claude/zorro». */
const FILES = new Set(
  Object.keys(import.meta.glob('../assets/avatares/*/*.webp')).map((p) =>
    p.replace('../assets/avatares/', '').replace('.webp', ''),
  ),
);

describe('retratos', () => {
  it('cada animal de los catálogos y cada profesor tiene su retrato', () => {
    for (const [ia, list] of Object.entries(STUDENT_CATALOG)) {
      for (const { id } of list) expect(FILES.has(`${ia}/${id}`), id).toBe(true);
    }
    for (const { id } of TEACHER_ANIMALS) {
      expect(FILES.has(`profesores/${id}`), id).toBe(true);
    }
  });

  it('las aulas guardadas con emojis pasan a sus retratos', () => {
    const old = { ...createDemoClassroom(T0) } as Record<string, unknown>;
    delete old['studentOrder'];
    const agents = (old['agents'] as { animal: string }[]).map((a, i) => ({
      ...a,
      animal: ['🦊', '🐢', '🐧'][i] ?? a.animal,
    }));
    const parsed = ClassroomStateSchema.parse({ ...old, agents });
    expect(parsed.agents.map((a) => a.animal)).toEqual(['zorro', 'tortuga', 'pinguino']);
    expect(parsed.studentOrder).toEqual({});
  });
});

describe('elegir alumnos', () => {
  it('cambia el retrato y el nombre de cada pupitre, en su orden, y nada más', () => {
    const before = createDemoClassroom(T0);
    const after = reducer(before, {
      type: 'setStudentOrder',
      now: T0,
      providerId: 'codex',
      order: ['gato', 'foca', 'lemur'],
    });
    const codex = after.agents.filter((a) => a.providerId === 'codex');
    expect(codex.map((a) => [a.animal, a.name])).toEqual([
      ['gato', 'Gato'],
      ['foca', 'Foca'],
    ]);
    // Sus tareas y su modelo siguen igual.
    expect(after.tasks).toEqual(before.tasks);
    expect(codex.map((a) => a.model)).toEqual(
      before.agents.filter((a) => a.providerId === 'codex').map((a) => a.model),
    );
    expect(after.studentOrder['codex']).toEqual(['gato', 'foca', 'lemur']);
  });

  it('no acepta animales de otra IA, repetidos ni menos que pupitres', () => {
    const s = createDemoClassroom(T0);
    for (const order of [['zorro', 'gato'], ['gato', 'gato'], ['gato']]) {
      const after = reducer(s, { type: 'setStudentOrder', now: T0, providerId: 'codex', order });
      expect(after.studentOrder['codex']).toBeUndefined();
    }
  });

  it('un alumno nuevo sale del orden elegido para su IA', () => {
    let s = createDemoClassroom(T0);
    s = reducer(s, {
      type: 'setStudentOrder',
      now: T0,
      providerId: 'claude',
      order: ['zorro', 'ajolote'],
    });
    expect(nextStudentAnimal(s, 'claude').id).toBe('ajolote');
    expect(nextStudentAnimal(s, 'codex').id).toBe('camaleon');
  });
});
