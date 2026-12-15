import { z } from 'zod';
import { TaskIdSchema } from './live';

/**
 * Lo que la app vigila del ordenador, fuera del aula: los puertos que abren
 * los alumnos y tu terminal, las versiones de los CLI de cada IA y si el Mac
 * se mantiene despierto mientras trabajan. Todo se valida aquí, en los dos
 * lados del IPC.
 */

/** Un puerto TCP escuchando, abierto por un alumno o por tu terminal. */
export const OpenPortSchema = z.object({
  port: z.number().int().min(1).max(65_535),
  pid: z.number().int().positive(),
  /** El programa, tal como lo nombra el sistema (node, python3…). */
  command: z.string().max(80),
  /** La tarea del alumno que lo abrió, o null si es de tu terminal. */
  taskId: TaskIdSchema.nullable(),
});
export type OpenPort = z.infer<typeof OpenPortSchema>;

export const PortNumberSchema = OpenPortSchema.shape.port;

/** Versiones de un CLI: la instalada y la última publicada (null si no se sabe). */
export const CliVersionsSchema = z.object({
  installed: z.string().max(40).nullable(),
  latest: z.string().max(40).nullable(),
  /** Cómo se actualiza, en una orden para leer; null si la app no sabe hacerlo. */
  how: z.string().max(200).nullable(),
});
export type CliVersions = z.infer<typeof CliVersionsSchema>;

export const CliUpdateResultSchema = z.object({
  ok: z.boolean(),
  /** La versión que queda instalada. */
  version: z.string().max(40).nullable(),
  /** Lo último que dijo la orden, para explicar un fallo. */
  output: z.string().max(2000),
});
export type CliUpdateResult = z.infer<typeof CliUpdateResultSchema>;

/** ¿La publicada es más nueva que la instalada? Compara «1.2.10» con «1.2.9» por números. */
export function isNewer(latest: string | null, installed: string | null): boolean {
  if (!latest || !installed) return false;
  const parts = (v: string) =>
    v
      .split(/[.-]/)
      .slice(0, 3)
      .map((p) => Number.parseInt(p, 10) || 0);
  const a = parts(latest);
  const b = parts(installed);
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

/** Estado de «mantener despierto»: si lo quieres y si ahora mismo lo está. */
export const AwakeStateSchema = z.object({
  enabled: z.boolean(),
  active: z.boolean(),
});
export type AwakeState = z.infer<typeof AwakeStateSchema>;
