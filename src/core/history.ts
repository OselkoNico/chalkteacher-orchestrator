import { z } from 'zod';

/**
 * El historial de conversaciones con el profesor. Cada proyecto guarda las
 * últimas MAX_SESSIONS en SQLite; se pueden volver a leer, pero no continuar:
 * el profesor solo recuerda lo que está en su memoria.
 */

/** Conversaciones que se guardan por proyecto; las más antiguas se borran. */
export const MAX_SESSIONS = 30;
/** Mensajes que guarda cada conversación (los mismos que el chat). */
export const MAX_SESSION_LINES = 200;
/** Largo del título: la primera frase que le dijiste. */
export const TITLE_LENGTH = 80;

export const HistoryLineSchema = z.object({
  from: z.enum(['tu', 'profesor']),
  text: z.string().max(20_000),
  at: z.number(),
  markdown: z.boolean().optional(),
  meta: z.string().max(200).optional(),
});
export type HistoryLine = z.infer<typeof HistoryLineSchema>;

export const ChatSessionSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().max(TITLE_LENGTH + 1),
  startedAt: z.number(),
  updatedAt: z.number(),
  lines: z.array(HistoryLineSchema).max(MAX_SESSION_LINES),
});
export type ChatSession = z.infer<typeof ChatSessionSchema>;

/** Lo que enseña la lista: sin los mensajes, que solo se leen al abrirla. */
export const SessionSummarySchema = ChatSessionSchema.omit({ lines: true }).extend({
  count: z.number().int().nonnegative(),
});
export type SessionSummary = z.infer<typeof SessionSummarySchema>;

/** Un mensaje del chat tal como lo tiene la ventana. */
interface ChatLike {
  from: string;
  text: string;
  at: number;
  markdown?: boolean;
  meta?: string;
}

/**
 * La conversación lista para guardar. Las tarjetas de avisos no se guardan
 * (son del aula, no de la charla). Sin nada dicho por ti, no hay nada que
 * guardar: devuelve null.
 */
export function toSession(id: string, messages: readonly ChatLike[]): ChatSession | null {
  const lines: HistoryLine[] = messages
    .filter(
      (m): m is ChatLike & { from: 'tu' | 'profesor' } => m.from === 'tu' || m.from === 'profesor',
    )
    .map(({ from, text, at, markdown, meta }) => ({
      from,
      text: text.slice(0, 20_000),
      at,
      ...(markdown ? { markdown } : {}),
      ...(meta ? { meta: meta.slice(0, 200) } : {}),
    }))
    .slice(-MAX_SESSION_LINES);
  const first = lines.find((l) => l.from === 'tu');
  if (!first) return null;
  return {
    id,
    title: sessionTitle(first.text),
    startedAt: lines[0]?.at ?? first.at,
    updatedAt: lines.at(-1)?.at ?? first.at,
    lines,
  };
}

/** La primera frase, en una línea y recortada. */
export function sessionTitle(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > TITLE_LENGTH ? `${flat.slice(0, TITLE_LENGTH)}…` : flat;
}

export function summarize(session: ChatSession): SessionSummary {
  const { lines, ...rest } = session;
  return { ...rest, count: lines.length };
}
