import type { ClassroomState, Task } from './types';

/**
 * Los avisos de los alumnos que salen en el chat del profesor como tarjetas
 * pequeñas: permisos pendientes, entregas para revisar, fallos, permisos
 * denegados y tareas que se quedaron a medias al cerrar la app. Los calcula la app a partir del estado del aula, sin pasar por el
 * modelo, así que no gastan ni un token.
 *
 * Cada aviso tiene una clave que cambia en cada intento de la tarea: así un
 * aviso nuevo es una tarjeta nueva, y el mismo aviso nunca sale dos veces.
 */

export type NoticeKind = 'permiso' | 'revision' | 'fallo' | 'denegado' | 'interrumpida';

export interface Notice {
  key: string;
  kind: NoticeKind;
  taskId: string;
}

/** Los avisos que piden algo ahora mismo, en el orden de la pizarra. */
export function activeNotices(state: ClassroomState): Notice[] {
  const notices: Notice[] = [];
  for (const task of state.tasks) {
    if (task.archived || task.discarded) continue;
    const kind = noticeKind(task);
    if (kind) notices.push({ key: noticeKey(task, kind), kind, taskId: task.id });
  }
  return notices;
}

function noticeKind(task: Task): NoticeKind | null {
  if (task.status === 'en_marcha' && task.interruption === 'esperando') return 'interrumpida';
  if (task.status === 'en_marcha' && task.permission?.state === 'pendiente') return 'permiso';
  if (task.status === 'en_revision') return 'revision';
  if (task.status === 'idea' && task.failure !== null) return task.denied ? 'denegado' : 'fallo';
  return null;
}

function noticeKey(task: Task, kind: NoticeKind): string {
  const base = `${kind}:${task.id}:${task.attempts}`;
  // Un mismo intento puede pedir varios permisos seguidos: cada uno es un aviso.
  return kind === 'permiso' ? `${base}:${task.resumes}:${task.permission?.command ?? ''}` : base;
}

/** Si el aviso sigue pidiendo algo; si no, su tarjeta se pliega en una línea. */
export function isPending(state: ClassroomState, notice: Notice): boolean {
  return activeNotices(state).some((n) => n.key === notice.key);
}

/** Lo que dice la tarjeta plegada: en qué quedó el aviso. */
export function resolvedLabel(state: ClassroomState, notice: Notice): string {
  const task = state.tasks.find((t) => t.id === notice.taskId);
  if (!task) return 'ya no está en la pizarra';
  if (task.discarded) return 'descartada';
  if (notice.kind === 'permiso') {
    if (task.denied && task.status !== 'en_marcha') return 'permiso denegado';
    return 'permiso respondido';
  }
  if (notice.kind === 'interrumpida') {
    if (task.status === 'en_marcha' || task.status === 'en_revision') return 'reanudada';
    if (task.status === 'idea') return 'dejada en ideas';
  }
  if (task.status === 'terminada') return 'aprobada';
  if (task.changesRequested !== null) return 'devuelta con cambios';
  if (task.status === 'en_marcha' || task.status === 'lista' || task.status === 'bloqueada')
    return notice.kind === 'revision' ? 'devuelta con cambios' : 'reintentando';
  return 'resuelto';
}

/** El título corto de cada clase de aviso. */
export const NOTICE_TITLES: Record<NoticeKind, string> = {
  permiso: 'pide permiso',
  revision: 'ha terminado: para revisar',
  fallo: 'no pudo terminar',
  denegado: 'se paró sin el permiso',
  interrumpida: 'se quedó a medias al cerrar la app',
};

/** Palabras que deja leer al profesor de cada tarea: un resumen, nunca el registro entero. */
export const BRIEF_WORDS = 200;

/** Máximo de tareas que se le resumen al profesor en un mismo mensaje. */
const MAX_BRIEFS = 5;

/** Preguntas de Osel que piden saber cómo van las cosas o decidir sobre una entrega. */
const STATUS_QUESTION =
  /c[oó]mo va|qu[eé] tal|estado|resumen|revis|termin|entreg|aprueb|apruebo|descart|cambios|fall|deneg|permiso|decid|opinas/i;

/**
 * Las tareas que el profesor necesita conocer para contestar este mensaje, ya
 * resumidas: las que Osel nombra (T3) y, si pregunta cómo va o tiene que
 * decidir, las que esperan algo de él. Si no hace falta, no se manda nada y
 * no se gasta ni un token.
 */
export function briefsFor(state: ClassroomState, message: string): string[] {
  const named = new Set((message.match(/\bT\d{1,5}\b/gi) ?? []).map((id) => id.toUpperCase()));
  const asks = STATUS_QUESTION.test(message);
  const waiting = new Set(activeNotices(state).map((n) => n.taskId));
  const picked = state.tasks.filter(
    (t) => !t.discarded && (named.has(t.id) || (asks && waiting.has(t.id))),
  );
  return picked.slice(-MAX_BRIEFS).map((task) => taskBrief(state, task));
}

/** Una tarea en pocas líneas para el profesor, con el informe del alumno recortado. */
export function taskBrief(state: ClassroomState, task: Task): string {
  const agent = state.agents.find((a) => a.id === task.agentId);
  const parts = [`${task.id} «${task.title}» (${task.status}${agent ? `, ${agent.name}` : ''})`];
  if (task.changes.length > 0) {
    const files = task.changes.slice(0, 8).map((c) => `${c.path} +${c.added}/−${c.removed}`);
    const more = task.changes.length > 8 ? ` y ${task.changes.length - 8} más` : '';
    parts.push(`Archivos: ${files.join(', ')}${more}.`);
  }
  if (task.permission?.state === 'pendiente') {
    parts.push(`Pide permiso: ${task.permission.what || task.permission.command}.`);
  }
  if (task.interruption === 'esperando') {
    parts.push('Se quedó a medias al cerrar la app; espera a que Osel la reanude.');
  }
  if (task.denied) parts.push(`Se le denegó: ${task.denied}.`);
  if (task.failure) parts.push(`Falló: ${task.failure}`);
  if (task.changesRequested) parts.push(`Cambios pedidos: ${task.changesRequested}`);
  if (task.summary) parts.push(`Informe del alumno: ${firstWords(task.summary, BRIEF_WORDS)}`);
  return firstWords(parts.join(' '), BRIEF_WORDS + 60);
}

/** Las primeras n palabras, con «…» si se ha cortado. */
export function firstWords(text: string, n: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length <= n ? words.join(' ') : `${words.slice(0, n).join(' ')}…`;
}
