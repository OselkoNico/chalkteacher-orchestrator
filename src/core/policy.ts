import { z } from 'zod';
import { judgeCommand, splitCommand } from './blacklist';
import { GATE_TOOL, type PermissionRequest } from './permissions';
import { t } from '../i18n';

/**
 * Cuánto pregunta la app antes de dejar hacer algo a un alumno. Encima de la
 * lista negra (blacklist.ts), que manda siempre: lo prohibido nunca llega aquí.
 * Esto solo decide qué parte de lo que «pregunta» se puede aprobar sola.
 *
 * - Estricto: pregunta todo, aunque tengas reglas.
 * - Smart: aprueba solo lo de poco riesgo y lo que cubren tus reglas. Instalar
 *   las dependencias, solo si son las de tu proyecto, sin cambios del alumno.
 * - Confiado: aprueba casi todo; sigue preguntando borrar carpetas, órdenes
 *   encadenadas, pisar a otra tarea y pasarse del presupuesto.
 *
 * Las reglas nacen de lo que apruebas: si apruebas lo mismo dos veces, la app
 * te propone no volver a preguntarlo. Tú decides si se crea.
 */

export const PermissionLevelSchema = z.enum(['estricto', 'smart', 'confiado']);
export type PermissionLevel = z.infer<typeof PermissionLevelSchema>;

export const LEVEL_LABELS: Record<PermissionLevel, string> = t.labels.permissionLevels;

export const LEVEL_HELP: Record<PermissionLevel, string> = t.labels.permissionHelp;

const KeySchema = z.string().min(1).max(400);

export const RuleSchema = z.object({
  key: KeySchema,
  /** Lo que permite, en claro («Instalar paquetes nuevos con npm»). */
  label: z.string().max(300),
  createdAt: z.number(),
});
export type Rule = z.infer<typeof RuleSchema>;

export const ProposalSchema = z.object({
  key: KeySchema,
  label: z.string().max(300),
  /** Cuántas veces lo has aprobado. */
  count: z.number().int().min(1),
});
export type Proposal = z.infer<typeof ProposalSchema>;

export const PermissionPolicySchema = z.object({
  level: PermissionLevelSchema.default('smart'),
  rules: z.array(RuleSchema).max(100).default([]),
  /** Cuántas veces has aprobado cada cosa que podría ser una regla. */
  approvals: z.record(KeySchema, z.number().int().min(0)).default({}),
  proposals: z.array(ProposalSchema).max(20).default([]),
  /** Lo que dijiste que siga preguntando: no se vuelve a proponer. */
  dismissed: z.array(KeySchema).max(200).default([]),
});
export type PermissionPolicy = z.infer<typeof PermissionPolicySchema>;

export const DEFAULT_POLICY: PermissionPolicy = {
  level: 'smart',
  rules: [],
  approvals: {},
  proposals: [],
  dismissed: [],
};

/** Aprobar lo mismo estas veces hace que la app proponga la regla. */
export const PROPOSE_AFTER = 2;

/** De qué tipo es lo que pide. */
export type Category =
  /** Instalar lo que el proyecto ya declara (npm ci, pnpm install a secas). */
  | 'instalar_lock'
  /** Instalar paquetes nuevos, o descargar y ejecutar uno (npx). */
  | 'instalar'
  | 'red'
  | 'leer_fuera'
  | 'borrar'
  | 'servidor'
  /** Cambiar un archivo que otra tarea en marcha está cambiando. */
  | 'otra_tarea'
  | 'presupuesto'
  /** Varias órdenes juntas, tuberías, redirecciones…: siempre se pregunta. */
  | 'compuesta'
  | 'otro';

export interface Classified {
  category: Category;
  /** La regla que lo cubriría, o null si nunca puede haber regla para esto. */
  rule: { key: string; label: string } | null;
}

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
const READ_TOOLS = new Set(['Read', 'Grep', 'Glob']);
/** Programas que ejecutan otro: lo de dentro no se ve bien, así que no hay regla. */
const RUNS_OTHERS = new Set([
  'env',
  'command',
  'builtin',
  'exec',
  'nohup',
  'timeout',
  'time',
  'nice',
  'xargs',
  'bash',
  'sh',
  'zsh',
  'dash',
  'eval',
  'source',
  '.',
]);

/** Clasifica una petición de permiso y dice qué regla la cubriría. */
export function classify(request: Pick<PermissionRequest, 'tool' | 'command'>): Classified {
  const { tool, command } = request;
  if (tool === 'Presupuesto') return { category: 'presupuesto', rule: null };
  if (EDIT_TOOLS.has(tool)) return { category: 'otra_tarea', rule: null };
  if (READ_TOOLS.has(tool)) {
    // Read lee un archivo (vale su carpeta); Grep y Glob ya buscan en una carpeta.
    const dir = tool === 'Read' ? parentDir(command) : cleanDir(command);
    return {
      category: 'leer_fuera',
      rule: dir ? { key: `leer:${dir}`, label: `Leer archivos de ${dir}` } : null,
    };
  }
  if (tool === 'WebFetch') {
    const host = hostOf(command);
    return {
      category: 'red',
      rule: host ? { key: `red:${host}`, label: `Leer o descargar de ${host}` } : null,
    };
  }
  if (tool !== 'Bash') return { category: 'otro', rule: null };

  const words = simpleWords(command);
  if (!words) return { category: 'compuesta', rule: null };
  const program = words[0] ?? '';
  const rest = words.slice(1).filter((w) => !w.startsWith('-'));
  const exact = {
    key: `orden:${words.join(' ')}`,
    label: `Ejecutar «${words.join(' ').slice(0, 120)}»`,
  };
  const verdict = judgeCommand(command);
  if (verdict.kind !== 'preguntar') return { category: 'otro', rule: exact };
  const reason = verdict.reason;

  if (reason.startsWith('descarga y ejecuta'))
    return {
      category: 'instalar',
      rule: {
        key: `instalar:${program}`,
        label: `Descargar y ejecutar paquetes con ${program}`,
      },
    };
  if (reason.startsWith('instala')) {
    const at = rest.findIndex((w) => ['install', 'i', 'in', 'add', 'ci'].includes(w));
    const packages = at === -1 ? [] : rest.slice(at + 1);
    const adds = rest[at] === 'add' || packages.length > 0;
    return adds
      ? {
          category: 'instalar',
          rule: { key: `instalar:${program}`, label: `Instalar paquetes nuevos con ${program}` },
        }
      : {
          category: 'instalar_lock',
          rule: {
            key: `instalar_lock:${program}`,
            label: `Instalar las dependencias que ya pide el proyecto con ${program}`,
          },
        };
  }
  if (reason.startsWith('quiere leer fuera')) return { category: 'leer_fuera', rule: exact };
  if (program === 'git' && reason.startsWith('descarga')) {
    const sub = rest[0] ?? '';
    return {
      category: 'red',
      rule: { key: `red:git ${sub}`, label: `Usar «git ${sub}» (descarga de la red)` },
    };
  }
  if (reason.startsWith('descarga') || reason.startsWith('consulta GitHub')) {
    const host = program === 'gh' ? 'github.com' : hostOf(words.find(isUrl) ?? '');
    return {
      category: 'red',
      rule: host ? { key: `red:${host}`, label: `Leer o descargar de ${host}` } : null,
    };
  }
  if (reason.startsWith('borra')) return { category: 'borrar', rule: exact };
  if (reason.startsWith('abre un servidor') || reason.startsWith('deja un proceso'))
    return { category: 'servidor', rule: exact };
  return { category: 'otro', rule: exact };
}

/** Un remoto, una rama o una opción sin sorpresas de `git fetch` y `git ls-remote`. */
const PLAIN_FETCH =
  /^(\w[\w./-]*|-[apqtv]+|--(all|prune|tags|quiet|verbose|heads|unshallow|depth=\d+))$/;

/** Lo que el nivel aprueba solo, sin reglas. */
function levelAllows(level: PermissionLevel, request: PermissionRequest, c: Category): boolean {
  if (level === 'estricto') return false;
  if (level === 'confiado')
    return !['borrar', 'otra_tarea', 'presupuesto', 'compuesta'].includes(c);
  // Smart: solo lo de poco riesgo.
  if (c === 'instalar_lock') return request.trustedInstall === true;
  if (c === 'red' && request.tool === 'Bash') {
    const words = simpleWords(request.command) ?? [];
    const sub = words.slice(1).find((w) => !w.startsWith('-'));
    return (
      words[0] === 'git' &&
      (sub === 'fetch' || sub === 'ls-remote') &&
      words.slice(1).every((w) => PLAIN_FETCH.test(w))
    );
  }
  return false;
}

/** Si una regla cubre esta clave. Las de leer cubren también las carpetas de dentro. */
function covers(rule: Rule, key: string): boolean {
  if (rule.key === key) return true;
  return rule.key.startsWith('leer:') && key.startsWith(`${rule.key}/`);
}

/**
 * ¿Se aprueba sola esta petición? Devuelve por qué (para el registro), o null
 * si hay que preguntarte. Lo prohibido nunca llega aquí: lo para antes la lista negra.
 */
export function autoDecision(policy: PermissionPolicy, request: PermissionRequest): string | null {
  // Una puerta de decisión es tuya siempre: ningún nivel ni regla la pasa solo.
  if (request.tool === GATE_TOOL) return null;
  // Salir del sandbox, tampoco: una regla para «npm test» no vale para eso.
  if (request.unsandboxed) return null;
  // Por si acaso: lo que la lista negra prohíbe no se aprueba nunca, lo diga quien lo diga.
  if (request.tool === 'Bash' && judgeCommand(request.command).kind === 'prohibido') return null;
  const { category, rule } = classify(request);
  if (levelAllows(policy.level, request, category)) return `nivel ${LEVEL_LABELS[policy.level]}`;
  if (policy.level === 'estricto' || !rule || category === 'compuesta') return null;
  // Si el alumno ha cambiado las dependencias, ya no es «lo que pide el proyecto».
  if (category === 'instalar_lock' && !request.trustedInstall) return null;
  const match = policy.rules.find((r) => covers(r, rule.key));
  return match ? `tu regla «${match.label}»` : null;
}

/**
 * Apunta que has aprobado algo. A la segunda vez (si no hay ya regla, no lo
 * descartaste y el nivel no lo aprueba solo) te propone la regla.
 */
export function noteApproval(
  policy: PermissionPolicy,
  request: PermissionRequest,
): PermissionPolicy {
  if (request.tool === GATE_TOOL || request.unsandboxed) return policy;
  const { category, rule } = classify(request);
  if (!rule || category === 'compuesta') return policy;
  // Instalar lo que ya pide el proyecto lo decide el nivel: una regla no añadiría nada.
  if (category === 'instalar_lock') return policy;
  if (levelAllows(policy.level === 'estricto' ? 'smart' : policy.level, request, category))
    return policy;
  if (policy.rules.some((r) => covers(r, rule.key))) return policy;
  if (policy.dismissed.includes(rule.key)) return policy;
  const count = (policy.approvals[rule.key] ?? 0) + 1;
  const approvals = trimRecord({ ...policy.approvals, [rule.key]: count }, 200);
  const already = policy.proposals.some((p) => p.key === rule.key);
  const proposals =
    count >= PROPOSE_AFTER && !already
      ? [...policy.proposals, { key: rule.key, label: rule.label, count }].slice(-20)
      : policy.proposals.map((p) => (p.key === rule.key ? { ...p, count } : p));
  return { ...policy, approvals, proposals };
}

/** Aceptas la regla propuesta: a partir de ahora (en Smart y Confiado) no se pregunta. */
export function acceptProposal(
  policy: PermissionPolicy,
  key: string,
  now: number,
): PermissionPolicy {
  const proposal = policy.proposals.find((p) => p.key === key);
  if (!proposal) return policy;
  const rest = Object.fromEntries(Object.entries(policy.approvals).filter(([k]) => k !== key));
  return {
    ...policy,
    rules: [
      ...policy.rules.filter((r) => r.key !== key),
      { key, label: proposal.label, createdAt: now },
    ].slice(-100),
    proposals: policy.proposals.filter((p) => p.key !== key),
    approvals: rest,
  };
}

/** Prefieres que siga preguntando: no se vuelve a proponer. */
export function dismissProposal(policy: PermissionPolicy, key: string): PermissionPolicy {
  if (!policy.proposals.some((p) => p.key === key)) return policy;
  return {
    ...policy,
    proposals: policy.proposals.filter((p) => p.key !== key),
    dismissed: [...policy.dismissed.filter((k) => k !== key), key].slice(-200),
  };
}

/** Quitas una regla: vuelve a preguntar (y se puede volver a proponer). */
export function removeRule(policy: PermissionPolicy, key: string): PermissionPolicy {
  const rest = Object.fromEntries(Object.entries(policy.approvals).filter(([k]) => k !== key));
  return { ...policy, rules: policy.rules.filter((r) => r.key !== key), approvals: rest };
}

// ---------------------------------------------------------------------------

/**
 * Las palabras de una orden sencilla (un programa con sus argumentos), o null
 * si es compuesta: varias órdenes, tuberías, redirecciones, `$(…)`, variables
 * o un programa que ejecuta otro. Así una regla nunca cuela algo pegado detrás.
 */
function simpleWords(command: string): string[] | null {
  if (command.endsWith('…')) return null; // Cortada: no se ve entera.
  if (/[`$&|;<>\n\\*?{}~]/.test(command)) return null;
  const parts = splitCommand(command);
  if (parts.length !== 1) return null;
  const words = parts[0] ?? [];
  const first = words[0] ?? '';
  if (!first || first.includes('=')) return null;
  const program = first.split('/').pop() ?? first;
  if (RUNS_OTHERS.has(program)) return null;
  return [program, ...words.slice(1)];
}

function isUrl(word: string): boolean {
  return /^https?:\/\//.test(word);
}

function hostOf(url: string): string | null {
  const host = /^https?:\/\/([^/:?#@]+)(?::\d+)?(?:[/?#]|$)/i.exec(url)?.[1];
  return host ? host.toLowerCase() : null;
}

function parentDir(path: string): string | null {
  const clean = path.replace(/\/+$/, '');
  return cleanDir(clean.slice(0, clean.lastIndexOf('/')));
}

/**
 * Una carpeta absoluta y concreta para una regla de leer. Nada de «/» ni de tu
 * carpeta personal entera (/Users/tú): como mínimo tres niveles.
 */
function cleanDir(path: string): string | null {
  const clean = path.replace(/\/+$/, '');
  if (!clean.startsWith('/') || clean.includes('/..') || clean.includes('/./')) return null;
  return clean.split('/').filter(Boolean).length >= 3 ? clean : null;
}

function trimRecord(record: Record<string, number>, max: number): Record<string, number> {
  const entries = Object.entries(record);
  return entries.length <= max ? record : Object.fromEntries(entries.slice(-max));
}
