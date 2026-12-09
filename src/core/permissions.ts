import { z } from 'zod';
import { describeCommand, judgeCommand } from './blacklist';

/**
 * Permisos de los alumnos reales. No se pregunta por todo (lo que no le gusta
 * de Orca): leer, editar dentro de su carpeta, pasar las pruebas y mirar git
 * lo hacen solos. Solo se para y pregunta lo que tiene riesgo: instalar
 * dependencias, usar la red o tocar algo fuera de su carpeta. Y hay un suelo
 * fijo (como en Hermes), la lista negra de blacklist.ts, que no se ofrece
 * nunca, ni aunque lo pida.
 * La petición va a su sesión, a su ficha y al panel, nunca al chat del profesor.
 */

export const PermissionRequestSchema = z.object({
  /** Herramienta del CLI: Bash para una orden, o el nombre de otra (WebFetch…). */
  tool: z.string().min(1).max(60),
  /** La orden exacta que quiere ejecutar, o lo que quiere hacer. */
  command: z.string().min(1).max(300),
  /** Por qué lo necesita, en sus palabras. */
  reason: z.string().max(300),
  /** Lo que quiere hacer, en claro («Instalar zod con npm»). Lo pone la app, no el alumno. */
  what: z.string().max(300).default(''),
});
export type PermissionRequest = z.infer<typeof PermissionRequestSchema>;

export const PermissionSchema = PermissionRequestSchema.extend({
  state: z.enum(['pendiente', 'aprobado']),
  /**
   * En vivo: el alumno sigue trabajando y espera tu respuesta en ese momento
   * (Claude Code, a través del guardia). Si no, se paró al final de su turno.
   */
  live: z.boolean().default(false),
  /** En vez de aprobar o denegar, otra instrucción tuya («usa valibot en vez de zod»). */
  instruction: z.string().max(500).nullable().default(null),
});
export type Permission = z.infer<typeof PermissionSchema>;

/** La línea con la que un alumno pide permiso al acabar su turno. */
const MARKER = /^\s*PERMISO:\s*`?([^`|\n]+?)`?\s*(?:\|\s*(.*))?$/gim;

/** Si la orden está en la lista negra, el motivo; si se puede preguntar, null. */
export function neverAllowed(command: string): string | null {
  const verdict = judgeCommand(command);
  return verdict.kind === 'prohibido' ? verdict.reason : null;
}

/** Busca la última petición de permiso del mensaje final y la quita del resumen. */
export function extractPermission(summary: string | null): {
  summary: string | null;
  request: PermissionRequest | null;
} {
  if (!summary) return { summary, request: null };
  let request: PermissionRequest | null = null;
  for (const match of summary.matchAll(MARKER)) {
    const command = (match[1] ?? '').trim().slice(0, 300);
    if (command) {
      request = {
        tool: 'Bash',
        command,
        reason: (match[2] ?? '').trim().slice(0, 300),
        what: describeCommand(command).slice(0, 300),
      };
    }
  }
  if (!request) return { summary, request: null };
  const clean = summary.replace(MARKER, '').trim();
  return { summary: clean || null, request };
}

/**
 * Lo que se le dice al alumno al aprobarle el permiso, para que siga donde lo
 * dejó. Si era una orden, ya la ha ejecutado la app y se le cuenta cómo fue.
 */
export function resumePrompt(
  permission: PermissionRequest,
  ran: { ok: boolean; output: string } | null = null,
): string {
  const lines = ran
    ? [
        `Aprobado. La app ha ejecutado por ti: ${permission.command}`,
        ran.ok ? 'Salió bien. Lo último que escribió:' : 'Falló. Lo último que escribió:',
        '```',
        ran.output,
        '```',
      ]
    : [`Tienes permiso para: ${permission.command}`];
  lines.push(
    'Sigue con la tarea donde la dejaste. Las mismas reglas que antes.',
    'Si necesitas otra cosa con riesgo, vuelve a parar y pídela igual.',
  );
  return lines.join('\n');
}

/** Lo que se le dice al alumno cuando, en vez de aprobar, le das otra instrucción. */
export function insteadPrompt(permission: PermissionRequest, instruction: string): string {
  return [
    `No se te da permiso para: ${permission.command}`,
    `En su lugar, la persona te dice: ${instruction}`,
    'Hazle caso y sigue con la tarea donde la dejaste. Las mismas reglas que antes.',
  ].join('\n');
}

/** Lo que se le dice al alumno al devolverle su entrega con cambios: sigue en su sesión. */
export function changesPrompt(feedback: string): string {
  return [
    'La persona ha revisado tu entrega y pide cambios:',
    feedback,
    'Hazlos en esta misma carpeta, sobre lo que ya hiciste. Las mismas reglas que antes.',
    'Al acabar, resume en dos o tres frases qué has cambiado.',
  ].join('\n');
}

/** Lo que se le dice al alumno al reanudarlo después de cerrarse la app a mitad de su tarea. */
export function restartPrompt(notes: string | null = null): string {
  return [
    'La app se cerró mientras trabajabas y se te cortó a mitad. Lo que llevabas sigue en esta carpeta.',
    ...(notes ? [`Lee primero tu ficha (${notes}): ahí apuntaste lo hecho y lo que falta.`] : []),
    'Mira cómo está (por ejemplo, con git status y git diff) y sigue con la tarea donde la dejaste. Las mismas reglas que antes.',
    'Al acabar, resume en dos o tres frases qué has cambiado y por qué.',
  ].join('\n');
}

/** Las instrucciones de permisos que lleva todo encargo, en pocas palabras. */
export const PERMISSION_RULES = [
  '- Si necesitas instalar dependencias, usar la red o tocar algo fuera de esta carpeta, no lo intentes ni busques rodeos: para y termina con una última línea así:',
  '  PERMISO: <orden exacta> | <para qué la necesitas, en una frase clara en español>',
  '  Si te lo aprueban, la app ejecutará esa orden por ti y seguirás donde lo dejaste.',
];

/** Con Claude Code la app pregunta en el momento: puede intentarlo y esperar la respuesta. */
export const LIVE_PERMISSION_RULES = [
  '- Si necesitas instalar dependencias, ejecuta la orden de instalar tal cual y explica en su descripción, en español y en una frase, para qué lo necesitas: la persona la aprueba o la deniega en ese momento. Si la deniega, no busques rodeos.',
  '- Hay una lista negra (push, commit, sudo, borrar fuera de esta carpeta, credenciales…) que se niega siempre: no la intentes.',
];
