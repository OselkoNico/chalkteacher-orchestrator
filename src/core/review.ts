import { z } from 'zod';

/**
 * Revisar una entrega con calma: puntos de control para deshacer y
 * comentarios por línea en el diff.
 *
 * Un punto de control es una foto de la carpeta de la tarea tal como la dejó
 * el alumno al entregar (un commit de git que no está en ninguna rama, guardado
 * con una referencia propia). Volver a uno nunca pierde nada: lo que había
 * antes queda como otro punto de control.
 *
 * Los comentarios por línea se juntan en una lista corta que viaja con «Pedir
 * cambios» al mismo alumno.
 */

/** Hash completo de un commit o un árbol de git. */
export const ShaSchema = z.string().regex(/^[0-9a-f]{40}$/);

/** Puntos de control que se guardan por tarea. Los más viejos se olvidan. */
export const MAX_CHECKPOINTS = 12;

export const CheckpointSchema = z.object({
  /** El commit con la foto de la carpeta. */
  sha: ShaSchema,
  /** Su árbol: dos fotos con el mismo árbol son la misma carpeta. */
  tree: ShaSchema,
  at: z.number(),
  /** «entrega»: lo que entregó el alumno. «antes_de_volver»: cómo estaba al volver a otro. */
  kind: z.enum(['entrega', 'antes_de_volver']),
  added: z.number().int().min(0),
  removed: z.number().int().min(0),
  files: z.number().int().min(0),
});
export type Checkpoint = z.infer<typeof CheckpointSchema>;

/** Lo que devuelve la app al hacer la foto, antes de saber cuándo ni de qué tipo. */
export const SnapshotSchema = CheckpointSchema.pick({ sha: true, tree: true });
export type Snapshot = z.infer<typeof SnapshotSchema>;

/** Comentarios por entrega: una lista corta, no una revisión de código entera. */
export const MAX_COMMENTS = 20;

export const ReviewCommentSchema = z.object({
  sha: ShaSchema.optional(),
  id: z.string().max(40),
  path: z.string().min(1).max(500),
  /** Número de línea en el archivo nuevo, o en el viejo si la línea se quitó. */
  line: z.number().int().min(1),
  /** La línea se quitó: el número es el de antes. */
  removed: z.boolean().default(false),
  /** El texto de la línea, recortado, para que el alumno la encuentre aunque se mueva. */
  quote: z.string().max(160),
  text: z.string().trim().min(1).max(500),
});
export type ReviewComment = z.infer<typeof ReviewCommentSchema>;

/** Una línea del diff, lista para pintarla y comentarla. */
export interface DiffLine {
  kind: 'archivo' | 'tramo' | 'contexto' | 'añadida' | 'quitada' | 'otra';
  text: string;
  /** Archivo al que pertenece (desde su cabecera). */
  path: string | null;
  /** Dónde comentarla: null en cabeceras y líneas de git. */
  anchor: { line: number; removed: boolean } | null;
}

/**
 * Parte un diff unificado de git en líneas con su archivo y su número de
 * línea, para poder comentar cada una.
 */
export function parsePatch(patch: string): DiffLine[] {
  const lines: DiffLine[] = [];
  let path: string | null = null;
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  for (const text of patch.split('\n')) {
    if (text.startsWith('diff --git ')) {
      inHunk = false;
      // «diff --git a/x b/x»: el nombre nuevo, por si no hay «+++» (binarios, renombres).
      const match = / b\/(.+)$/.exec(text);
      path = match?.[1] ?? null;
      lines.push({ kind: 'archivo', text, path, anchor: null });
      continue;
    }
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) {
      inHunk = true;
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      lines.push({ kind: 'tramo', text, path, anchor: null });
      continue;
    }
    if (!inHunk) {
      if (text.startsWith('+++ ') && text !== '+++ /dev/null') path = text.slice(6);
      if (text !== '') lines.push({ kind: 'otra', text, path, anchor: null });
      continue;
    }
    if (text.startsWith('+')) {
      lines.push({ kind: 'añadida', text, path, anchor: { line: newLine, removed: false } });
      newLine += 1;
    } else if (text.startsWith('-')) {
      lines.push({ kind: 'quitada', text, path, anchor: { line: oldLine, removed: true } });
      oldLine += 1;
    } else if (text.startsWith(' ')) {
      lines.push({ kind: 'contexto', text, path, anchor: { line: newLine, removed: false } });
      oldLine += 1;
      newLine += 1;
    } else if (text !== '') {
      // «\ No newline at end of file», el aviso de diff cortado…
      lines.push({ kind: 'otra', text, path, anchor: null });
    }
  }
  return lines;
}

/** «src/login.ts:12», o «… :12 (línea quitada)» si se quitó. */
export function commentPlace(comment: Pick<ReviewComment, 'path' | 'line' | 'removed'>): string {
  return `${comment.path}:${comment.line}${comment.removed ? ' (línea quitada)' : ''}`;
}

/** Máximo de lo que se le manda al alumno al pedir cambios. */
export const MAX_FEEDBACK = 6000;

/**
 * Lo que le llega al alumno al pedir cambios: tu texto, tus comentarios en
 * una lista corta y, si volviste a un punto de control, que su carpeta ha cambiado.
 */
export function feedbackFor(
  text: string,
  comments: readonly ReviewComment[],
  restoredTo: number | null,
): string {
  const parts: string[] = [];
  if (restoredTo !== null) {
    parts.push(
      `Antes de nada: la persona ha deshecho cambios tuyos. Tu carpeta ha vuelto a como estaba en el punto de control ${restoredTo}; mira git diff antes de seguir.`,
    );
  }
  if (text.trim()) parts.push(text.trim());
  if (comments.length > 0) {
    parts.push(
      [
        'Comentarios en líneas del diff:',
        ...comments.map(
          (c) => `- ${commentPlace(c)}${c.quote ? ` («${c.quote}»)` : ''}: ${c.text}`,
        ),
      ].join('\n'),
    );
  }
  return parts.join('\n\n').slice(0, MAX_FEEDBACK);
}

/**
 * Añade la foto de una entrega si la carpeta cambió desde la última. Devuelve
 * la lista nueva, sin pasar del máximo.
 */
export function withCheckpoint(list: readonly Checkpoint[], checkpoint: Checkpoint): Checkpoint[] {
  if (list.at(-1)?.tree === checkpoint.tree) return [...list];
  return [...list, checkpoint].slice(-MAX_CHECKPOINTS);
}

/**
 * Si la carpeta está como en su última entrega. Tras volver a un punto anterior,
 * el informe y las pruebas del alumno hablan de otra versión.
 */
export function isLastDelivery(task: {
  checkpoints: readonly Checkpoint[];
  restoredTo: string | null;
}): boolean {
  if (task.restoredTo === null) return true;
  const last = task.checkpoints.findLast((c) => c.kind === 'entrega');
  const now = task.checkpoints.find((c) => c.sha === task.restoredTo);
  return last !== undefined && last.tree === now?.tree;
}

/** El punto de control con el que coincide la carpeta ahora: el último que se entregó o al que volviste. */
export function currentCheckpoint(
  list: readonly Checkpoint[],
  current: string | null,
): Checkpoint | undefined {
  return current ? list.find((c) => c.sha === current) : list.at(-1);
}
