import { z } from 'zod';

/**
 * Permisos de los alumnos reales. No se pregunta por todo (lo que no le gusta
 * de Orca): leer, editar dentro de su carpeta, pasar las pruebas y mirar git
 * lo hacen solos. Solo se para y pregunta lo que tiene riesgo: instalar
 * dependencias, usar la red o tocar algo fuera de su carpeta. Y hay un suelo
 * fijo (como en Hermes) que no se ofrece nunca, ni aunque lo pida.
 * La petición va a su sesión, a su ficha y al panel, nunca al chat del profesor.
 */

export const PermissionRequestSchema = z.object({
  /** Herramienta del CLI: Bash para una orden, o el nombre de otra (WebFetch…). */
  tool: z.string().min(1).max(60),
  /** La orden exacta que quiere ejecutar, o lo que quiere hacer. */
  command: z.string().min(1).max(300),
  /** Por qué lo necesita, en sus palabras. */
  reason: z.string().max(300),
});
export type PermissionRequest = z.infer<typeof PermissionRequestSchema>;

export const PermissionSchema = PermissionRequestSchema.extend({
  state: z.enum(['pendiente', 'aprobado']),
});
export type Permission = z.infer<typeof PermissionSchema>;

/** La línea con la que un alumno pide permiso al acabar su turno. */
const MARKER = /^\s*PERMISO:\s*`?([^`|\n]+?)`?\s*(?:\|\s*(.*))?$/gim;

/** Lo que nunca se ofrece aprobar: catastrófico, fuera de tu control o que sale de tu equipo. */
const NEVER: { pattern: RegExp; why: string }[] = [
  { pattern: /(^|[\s;&|(])sudo\b|(^|[\s;&|(])su\s/, why: 'pide ser administrador' },
  {
    pattern: /\brm\s+(-[a-z]*\s+)*(\/|~|\$HOME)(\s|$|\/\*)/i,
    why: 'borraría tu disco o tu carpeta personal',
  },
  {
    pattern: /\bgit\s+(push|commit|checkout|reset\s+--hard|clean\b)/,
    why: 'git lo confirmas tú al aprobar',
  },
  {
    pattern: /\b(curl|wget)\b[^|]*\|\s*(ba|z)?sh\b/,
    why: 'ejecuta un programa descargado sin verlo',
  },
  {
    pattern: /\b(mkfs|diskutil|shutdown|reboot|halt)\b|\bdd\s+if=/,
    why: 'toca el disco o el sistema',
  },
  { pattern: /:\(\)\s*\{.*\};\s*:/, why: 'es una bomba de procesos' },
  { pattern: /\bchmod\s+(-R\s+)?777\s+\//, why: 'abre permisos de todo el sistema' },
  {
    pattern: /\b(npm|pnpm|yarn)\s+(publish|login|adduser|token)\b/,
    why: 'publica o toca tus credenciales',
  },
  { pattern: /\.(ssh|aws|gnupg)\b|\bsecurity\s+find-/, why: 'toca tus credenciales' },
];

/** Si la orden está en el suelo fijo, el motivo; si se puede preguntar, null. */
export function neverAllowed(command: string): string | null {
  return NEVER.find(({ pattern }) => pattern.test(command))?.why ?? null;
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
    if (command) request = { tool: 'Bash', command, reason: (match[2] ?? '').trim().slice(0, 300) };
  }
  if (!request) return { summary, request: null };
  const clean = summary.replace(MARKER, '').trim();
  return { summary: clean || null, request };
}

/** Lo que se le dice al alumno al aprobarle el permiso, para que siga donde lo dejó. */
export function resumePrompt(permission: PermissionRequest): string {
  return [
    `Tienes permiso para: ${permission.command}`,
    'Hazlo y sigue con la tarea donde la dejaste. Las mismas reglas que antes.',
    'Si necesitas otra cosa con riesgo, vuelve a parar y pídela igual.',
  ].join('\n');
}

/** Las instrucciones de permisos que lleva todo encargo, en pocas palabras. */
export const PERMISSION_RULES = [
  '- Si necesitas instalar dependencias, usar la red o tocar algo fuera de esta carpeta, no lo intentes ni busques rodeos: para y termina con una última línea así:',
  '  PERMISO: <orden exacta> | <por qué la necesitas>',
  '  Te contestarán y seguirás donde lo dejaste.',
];
