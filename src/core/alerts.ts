import { z } from 'zod';
import { stringsFor } from '../i18n';
import { activeNotices, type NoticeKind } from './notices';
import type { ClassroomState } from './types';

/**
 * Los avisos de escritorio: qué ha pasado y en qué tarea, para saberlo sin
 * abrir la app. Nunca llevan la orden que pide un permiso ni su contenido.
 */

/** Lo que manda la ventana al guardar: qué avisos quieres y en qué idioma. */
export const AlertRequestSchema = z.object({
  kinds: z.array(z.enum(['permiso', 'revision', 'fallo', 'denegado', 'interrumpida'])).max(5),
  language: z.enum(['es', 'en']),
});
export type AlertRequest = z.infer<typeof AlertRequestSchema>;

export interface DesktopAlert {
  /** La clave del aviso: al pulsarlo lleva a su tarea. */
  key: string;
  title: string;
  body: string;
}

const MAX_BODY = 90;

/**
 * Decide qué avisos salen en cada guardado. Recuerda los de cada proyecto, así
 * que uno ya visto no se repite aunque la tarea vaya a la papelera y vuelva. Un
 * permiso ya contestado sí: si el alumno pide lo mismo otra vez, te espera.
 */
export function createAlerts() {
  const known = new Map<string, Set<string>>();

  /**
   * `saved` lee lo que había guardado: solo se usa la primera vez de cada
   * proyecto, para que al abrir la app no salte lo que ya estaba pendiente.
   */
  return function alertsFor(
    project: string,
    state: ClassroomState,
    saved: () => ClassroomState | null,
    request: AlertRequest | null,
  ): DesktopAlert[] {
    const active = activeNotices(state);
    let seen = known.get(project);
    if (!seen) {
      seen = new Set(activeNotices(saved() ?? state).map((n) => n.key));
      known.set(project, seen);
    }
    const now = new Set(active.map((n) => n.key));
    for (const key of seen) if (key.startsWith('permiso:') && !now.has(key)) seen.delete(key);

    const alerts: DesktopAlert[] = [];
    for (const { key, kind, taskId } of active) {
      if (seen.has(key)) continue;
      seen.add(key);
      if (!request?.kinds.includes(kind)) continue;
      const title = state.tasks.find((t) => t.id === taskId)?.title ?? '';
      alerts.push({
        key,
        title: alertTitle(kind, request.language),
        body: alertBody(taskId, title),
      });
    }
    return alerts;
  };
}

function alertTitle(kind: NoticeKind, language: AlertRequest['language']): string {
  return stringsFor(language).labels.alerts[kind];
}

/** «T4 · título de la tarea», en una línea y recortado. */
export function alertBody(taskId: string, title: string): string {
  const line = `${taskId} · ${title.replace(/\s+/g, ' ').trim()}`;
  const letters = Array.from(line);
  return letters.length <= MAX_BODY
    ? line
    : `${letters
        .slice(0, MAX_BODY - 1)
        .join('')
        .trimEnd()}…`;
}
