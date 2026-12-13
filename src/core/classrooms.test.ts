import { describe, expect, it } from 'vitest';
import { sampleClassroom } from './fixtures/classroom';
import { busyTasks, projectName, teacherCount } from './classrooms';

describe('aulas por proyecto', () => {
  it('cuenta solo las aulas con profesor', () => {
    expect(
      teacherCount([
        { path: '/a', animal: 'buho', vacation: false, current: true },
        { path: '/b', animal: null, vacation: false, current: false },
        { path: '/c', animal: 'oso', vacation: true, current: false },
      ]),
    ).toBe(2);
  });

  it('el nombre del proyecto es su última carpeta', () => {
    expect(projectName('/Users/osel/web/')).toBe('web');
  });

  it('solo las tareas en marcha impiden dejar el aula', () => {
    const state = sampleClassroom(0);
    const tasks = state.tasks.map((t, i) => ({
      ...t,
      archived: false,
      status: i === 0 ? ('en_marcha' as const) : ('en_revision' as const),
    }));
    expect(busyTasks({ ...state, tasks })).toEqual(tasks.slice(0, 1).map((t) => t.id));
  });
});
