import { describe, expect, it } from 'vitest';
import { partOfDay, PrincipalNameSchema, principalGreeting } from './greeting';
import { sampleClassroom } from './fixtures/classroom';
import { emptyClassroom } from './teacherBrain';
import type { ClassroomState } from './types';

const at = (hour: number) => new Date(2026, 11, 16, hour, 5);

describe('saludo al director', () => {
  it('buenos días, tardes o noches según la hora', () => {
    expect(partOfDay(at(8))).toBe('morning');
    expect(partOfDay(at(15))).toBe('afternoon');
    expect(partOfDay(at(23))).toBe('night');
    expect(partOfDay(at(3))).toBe('night');
  });

  it('con tu nombre, o «director» a secas; sin nada pendiente, ninguna línea', () => {
    const empty = emptyClassroom(sampleClassroom(0));
    expect(principalGreeting('Osel', at(8), empty)).toEqual({
      title: 'Buenos días, director Osel.',
      items: [],
    });
    expect(principalGreeting('', at(22), empty).title).toBe('Buenas noches, director.');
  });

  it('cuenta lo que te espera, sin gastar tokens', () => {
    const now = at(9);
    const base = sampleClassroom(now.getTime());
    const [first, second, third, ...rest] = base.tasks;
    if (!first || !second || !third) throw new Error('faltan tareas');
    const state: ClassroomState = {
      ...base,
      tasks: [
        { ...first, status: 'en_revision' },
        { ...second, status: 'en_revision' },
        {
          ...third,
          status: 'programada',
          scheduledAt: new Date(2026, 11, 16, 11, 30).getTime(),
        },
        ...rest.map((task) => ({ ...task, status: 'terminada' as const })),
      ],
    };
    const { items } = principalGreeting('Osel', now, state);
    expect(items[0]).toBe('2 tareas para revisar');
    expect(items.at(-1)).toBe('la próxima programada, hoy a las 11:30');
  });

  it('el nombre se limpia y tiene tope', () => {
    expect(PrincipalNameSchema.parse('  Osel <b>\n ')).toBe('Osel b');
    expect(PrincipalNameSchema.safeParse('x'.repeat(41)).success).toBe(false);
  });
});
