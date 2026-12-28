import { z } from 'zod';
import { stringsFor, t, type Language } from '../i18n';
import { describeCommand, judgeCommand, type JudgeContext } from './blacklist';

/**
 * Permisos de los alumnos reales. No se pregunta por todo:
 * leer, editar dentro de su carpeta, pasar las pruebas y mirar git
 * lo hacen solos. Solo se para y pregunta lo que tiene riesgo: instalar
 * dependencias, usar la red o tocar algo fuera de su carpeta. Y hay un suelo
 * fijo, la lista negra de blacklist.ts, que no se ofrece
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
  /**
   * La app ha comprobado que instala justo lo que pide tu proyecto, sin cambios
   * del alumno en las dependencias. Sin esto, instalar se pregunta siempre.
   */
  trustedInstall: z.boolean().optional(),
  /**
   * Pide ejecutar la orden fuera de su sandbox (con internet y tus permisos).
   * Ningún nivel ni regla lo aprueba solo: lo decides tú cada vez.
   */
  unsandboxed: z.boolean().optional(),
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
export function extractPermission(
  summary: string | null,
  language?: Language,
  context: JudgeContext = {},
): {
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
        what: describeCommand(command, context, language).slice(0, 300),
      };
    }
  }
  if (!request) return { summary, request: null };
  const clean = summary.replace(MARKER, '').trim();
  return { summary: clean || null, request };
}

/**
 * Puerta de decisión: el alumno propone su plan sin tocar nada y se para
 * hasta que decidas. Llega como un permiso más (con esta «herramienta»), así
 * que se responde con las mismas tres salidas: seguir, otra instrucción o parar.
 */
export const GATE_TOOL = 'Plan';
const PLAN_MARKER = /^\s*PLAN LISTO\s*$/gim;

/** Lo que lleva el encargo mientras la puerta del plan está cerrada. */
export const GATE_RULES = [
  '- Puerta de decisión: antes de cambiar ningún archivo, explora lo necesario y propón tu plan en pocos pasos (qué archivos tocarás, cómo y cómo lo comprobarás). No cambies nada todavía.',
  '  Un solo plan, sin preguntas: la persona solo puede responder «Seguir», «Cambiar el plan» o «Parar». Si dudas entre dos caminos, elige el que recomiendas y nombra el otro en una línea, por si lo prefiere.',
  '  Si algo te bloquea (un permiso, una herramienta), dilo en el plan como un paso más, no como una pregunta.',
  '  Termina tu mensaje con una última línea que diga solo: PLAN LISTO',
  '  La persona decidirá si sigues, si cambias el plan o si paras.',
];

/** Si el alumno se ha parado en la puerta del plan: quita la marca y devuelve la petición. */
export function extractGate(
  summary: string | null,
  language?: Language,
): {
  summary: string | null;
  request: PermissionRequest | null;
} {
  if (!summary || !new RegExp(PLAN_MARKER.source, 'im').test(summary)) {
    return { summary, request: null };
  }
  const clean = summary.replace(PLAN_MARKER, '').trim() || null;
  const say = (language ? stringsFor(language) : t).asks;
  return {
    summary: clean,
    request: {
      tool: GATE_TOOL,
      command: say.plan,
      reason: say.planReason,
      what: say.plan,
    },
  };
}

/**
 * Lo que se le dice al alumno al aprobarle el permiso, para que siga donde lo
 * dejó. Si era una orden, ya la ha ejecutado la app y se le cuenta cómo fue.
 */
export function resumePrompt(
  permission: PermissionRequest,
  ran: { ok: boolean; output: string } | null = null,
): string {
  if (permission.tool === GATE_TOOL) {
    return [
      'La persona aprueba tu plan. Ahora hazlo, en esta misma carpeta.',
      'La puerta ya está abierta: no vuelvas a terminar con «PLAN LISTO» ni a pedir que decida el plan otra vez.',
      'Las mismas reglas que antes. Al acabar, resume en dos o tres frases qué has cambiado y por qué.',
    ].join('\n');
  }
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
  if (permission.tool === GATE_TOOL) {
    return [
      'La persona quiere que cambies tu plan:',
      instruction,
      'Rehazlo sin cambiar ningún archivo todavía y termina otra vez con la línea: PLAN LISTO',
    ].join('\n');
  }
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
    'Al acabar, resume en dos o tres frases la entrega entera (no solo estos cambios) y por qué.',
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
  '- Si necesitas instalar dependencias, ejecuta la orden de instalar tal cual (sin allowed_domains: al aprobarla ya tiene internet) y explica en su descripción, en español y en una frase, para qué lo necesitas: la persona la aprueba o la deniega en ese momento. Si la deniega, no busques rodeos.',
  '- Tus órdenes de terminal van en un sandbox: solo escriben en esta carpeta y no tienen internet (localhost sí). Si una orden falla solo por eso y de verdad lo necesita, repítela fuera del sandbox y di en su descripción para qué: la persona decide.',
  '- Hay una lista negra (push, commit, sudo, borrar fuera de esta carpeta, credenciales…) que se niega siempre: no la intentes.',
];
