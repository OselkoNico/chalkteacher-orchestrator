import { z } from 'zod';
import { TaskIdSchema } from './live';

/**
 * Abrir y editar archivos del proyecto en la columna central. Lo que cruza
 * entre la ventana y el proceso principal se valida con estos esquemas en los
 * dos lados. El proceso principal es quien decide de verdad qué se puede leer
 * y escribir: solo dentro del repositorio elegido (o de la carpeta de una
 * tarea real), nunca en .git y nunca siguiendo un enlace hacia fuera.
 */

/** Hasta 1 MB: más que eso no es un archivo para editar a mano. */
export const MAX_EDITABLE_BYTES = 1024 * 1024;

/**
 * Una ruta relativa a la raíz del repositorio, con «/». Sin «..», sin rutas
 * absolutas, sin caracteres de control y sin entrar en .git.
 */
export const RepoPathSchema = z
  .string()
  .min(1)
  .max(1000)
  .refine((path) => isSafeRelativePath(path), 'Ruta fuera del repositorio');

export function isSafeRelativePath(path: string): boolean {
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\\]/.test(path)) return false;
  if (path.startsWith('/') || /^[a-z]:/i.test(path)) return false;
  const parts = path.split('/');
  return parts.every((part) => part !== '' && part !== '.' && part !== '..' && part !== '.git');
}

/**
 * De dónde se lee el archivo: tu copia de trabajo (taskId null) o la carpeta
 * de una tarea real, donde están los cambios del alumno.
 */
export const FileSourceSchema = z.object({
  path: RepoPathSchema,
  taskId: TaskIdSchema.nullable(),
  /**
   * La rama de la tarea, por si ya se aprobó y su carpeta no existe: entonces
   * se enseñan sus cambios desde la rama, sin poder editarlos.
   */
  branch: z
    .string()
    .regex(/^[\w./-]{1,200}$/)
    .refine((b) => !b.includes('..') && !b.startsWith('-') && !b.startsWith('/'))
    .nullable()
    .default(null),
});
export type FileSource = z.input<typeof FileSourceSchema>;

/** Huella del contenido leído: al guardar se comprueba que nadie lo ha cambiado. */
export const FileVersionSchema = z.string().regex(/^[0-9a-f]{64}$/);

export const FileReadResultSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('texto'),
    content: z.string().max(MAX_EDITABLE_BYTES),
    /** Cómo estaba en el último commit: null si el archivo es nuevo. */
    original: z.string().max(MAX_EDITABLE_BYTES).nullable(),
    version: FileVersionSchema,
    /** Por qué no se puede guardar (p. ej. el alumno sigue trabajando), o null. */
    readOnly: z.string().max(300).nullable(),
  }),
  /** Binario, demasiado grande o que ya no existe: se dice por qué. */
  z.object({
    kind: z.literal('no_editable'),
    reason: z.string().max(300),
    /** No existe en disco: no se ofrece abrirlo en el editor. */
    missing: z.boolean().optional(),
  }),
]);
export type FileReadResult = z.infer<typeof FileReadResultSchema>;

export const FileWriteRequestSchema = FileSourceSchema.extend({
  content: z.string().max(MAX_EDITABLE_BYTES),
  version: FileVersionSchema,
});
export type FileWriteRequest = z.input<typeof FileWriteRequestSchema>;

export const FileWriteResultSchema = z.union([
  z.object({ ok: z.literal(true), version: FileVersionSchema }),
  z.object({ ok: z.literal(false), error: z.string().max(500) }),
]);
export type FileWriteResult = z.infer<typeof FileWriteResultSchema>;

/** ¿Tiene cambios respecto al último commit? */
export function hasChanges(file: Extract<FileReadResult, { kind: 'texto' }>): boolean {
  return file.original === null || file.original !== file.content;
}
