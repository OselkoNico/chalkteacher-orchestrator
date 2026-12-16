import type { Usage } from './types';
import { literalRequest } from './odd';

/**
 * Compresión del contexto del profesor. Cada ficha sigue la misma sesión del
 * CLI para no releer el repositorio, pero una charla larga hace que cada
 * turno arrastre todo lo anterior y se pague otra vez. Cuando un turno ya
 * mueve demasiados tokens de entrada, el siguiente empieza una sesión nueva
 * con un resumen corto. El resumen lo monta la app con lo que ya tiene (tus
 * mensajes literales, la ficha y su última respuesta): no gasta ni un token
 * en pedirle a un modelo que resuma.
 */

/** Tokens de entrada (con caché) de un turno a partir de los cuales se comprime. */
export const COMPACT_AFTER = 120_000;
/** Largo máximo de la última respuesta del profesor dentro del resumen. */
const LAST_REPLY_MAX = 1500;

/** Lo que leyó el modelo en el turno: entrada nueva más la que salió de caché. */
export function turnContext(usage: Usage | null): number {
  return usage ? usage.inputTokens + usage.cachedTokens : 0;
}

export function shouldCompact(usage: Usage | null, limit = COMPACT_AFTER): boolean {
  return turnContext(usage) >= limit;
}

/**
 * El resumen con el que arranca la sesión nueva: lo que le has dicho para
 * esta ficha, tal cual, y lo último que te contestó. La ficha va aparte, en
 * <ficha_actual>, como en cualquier turno.
 */
export function compactRecap(said: readonly string[], lastReply: string): string {
  const lines = [
    'La conversación anterior se ha comprimido para ahorrar tokens. Sigue desde aquí sin volver a leer lo que ya sabías salvo que haga falta.',
  ];
  const request = literalRequest(said);
  if (request) lines.push('Lo que te ha dicho Osel para esta ficha, literal:', request);
  const reply = lastReply.trim().slice(0, LAST_REPLY_MAX);
  if (reply) lines.push('Tu última respuesta:', reply);
  return lines.join('\n');
}
