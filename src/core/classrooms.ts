import { z } from 'zod';
import { TeacherAnimalSchema } from './teacherBrain';
import { UsageSchema, type ClassroomState } from './types';

/**
 * Las aulas: una por proyecto, cada una con su profesor. En la barra lateral
 * caben MAX_TEACHERS; para contratar otro hay que jubilar a uno.
 */
export const MAX_TEACHERS = 3;

export const ClassroomInfoSchema = z.object({
  /** La carpeta del repositorio del proyecto. */
  path: z.string().min(1),
  pending: z
    .array(
      z.object({
        taskId: z.string(),
        key: z.string(),
        kind: z.enum(['permiso', 'revision', 'fallo', 'denegado', 'interrumpida']),
        title: z.string(),
        owner: z.string(),
      }),
    )
    .optional(),
  savedAt: z.number().optional(),
  usageRows: z
    .array(
      z.object({
        id: z.string(),
        at: z.number(),
        agent: z.string(),
        task: z.string(),
        provider: z.string(),
        who: z.string(),
        usage: UsageSchema,
      }),
    )
    .optional(),
  /** Su profesor; null si el proyecto aún no tiene. */
  animal: TeacherAnimalSchema.nullable(),
  /** De vacaciones: el aula está en pausa hasta que vuelvas. */
  vacation: z.boolean(),
  /** Es el aula que tienes abierta. */
  current: z.boolean(),
});
export type ClassroomInfo = z.infer<typeof ClassroomInfoSchema>;

/** Profesores contratados en todas las aulas. */
export function teacherCount(list: readonly ClassroomInfo[]): number {
  return list.filter((c) => c.animal !== null).length;
}

/** El nombre del proyecto: la última carpeta de su ruta. */
export function projectName(path: string): string {
  return path.split('/').filter(Boolean).at(-1) ?? path;
}

/**
 * Las tareas que impiden dejar esta aula: las que tienen un alumno trabajando
 * ahora mismo, porque lo que cuente llegaría al aula equivocada. Las que
 * esperan revisión se guardan con su aula y siguen ahí al volver.
 */
export function busyTasks(state: ClassroomState): string[] {
  return state.tasks.filter((t) => !t.archived && t.status === 'en_marcha').map((t) => t.id);
}
