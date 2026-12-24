import type { z } from 'zod';
import { AutomationSchema, MAX_AUTOMATIONS } from './automations';
import { createClassroom } from './classroom';
import { dropDemoLeftovers } from './legacy';
import {
  AgentSchema,
  ClassroomStateSchema,
  LogEntrySchema,
  ProviderSchema,
  TaskSchema,
  type ClassroomState,
} from './types';

/**
 * Leer un aula guardada sin perderla por una pieza dañada: lo que no pasa el
 * esquema se aparta (y quien llama lo guarda), y el resto del aula sigue.
 */

/** Una pieza que no se puede leer, tal como estaba. */
export interface SetAside {
  /** «T4» si es una tarea; si no, qué parte del aula es. */
  what: string;
  data: unknown;
}

export interface Salvaged {
  state: ClassroomState;
  setAside: SetAside[];
}

/** `unreadable`: lo que ni siquiera es JSON, que quien llama ya ha separado. */
export function salvageClassroom(saved: unknown, unreadable: SetAside[] = []): Salvaged {
  // Un aula de cuando había modo demo se limpia antes de validarla.
  const whole = ClassroomStateSchema.safeParse(clean(saved));
  if (whole.success && unreadable.length === 0) return { state: whole.data, setAside: [] };

  const setAside: SetAside[] = [...unreadable];
  const aside = (what: string, data: unknown) => {
    setAside.push({ what, data });
  };
  if (!isRecord(saved)) {
    aside('aula', saved);
    return { state: createClassroom(), setAside };
  }
  const raw = clean(saved) as Record<string, unknown>;
  const fresh = createClassroom();

  /** Los elementos válidos de una lista; los demás, aparte. */
  const keep = <T>(field: string, schema: z.ZodType<T>, fallback: T[], max: number): T[] => {
    const value = raw[field];
    if (value === undefined) return fallback;
    if (!Array.isArray(value)) {
      aside(field, value);
      return fallback;
    }
    const good: T[] = [];
    for (const item of value as unknown[]) {
      const parsed = schema.safeParse(item);
      if (parsed.success) good.push(parsed.data);
      else aside(nameOf(item) ?? field, item);
    }
    // De más, se quedan los últimos: son los más recientes.
    for (const extra of good.splice(0, Math.max(0, good.length - max))) aside(field, extra);
    return good;
  };
  /** Un campo suelto: si no vale, el de un aula nueva. */
  const field = <K extends keyof ClassroomState>(key: K, fallback: ClassroomState[K]) => {
    if (raw[key] === undefined) return fallback;
    const parsed = ClassroomStateSchema.shape[key].safeParse(raw[key]);
    if (parsed.success) return parsed.data as ClassroomState[K];
    aside(key, raw[key]);
    return fallback;
  };

  const providers = keep('providers', ProviderSchema, fresh.providers, 50);
  const agents = keep('agents', AgentSchema, fresh.agents, 200);
  const log = keep('log', LogEntrySchema, [], 1000);
  const automations = keep('automations', AutomationSchema, [], MAX_AUTOMATIONS);
  const seen = new Set<string>();
  const tasks = keep('tasks', TaskSchema, [], 5000).filter((task) => {
    if (!seen.has(task.id)) return Boolean(seen.add(task.id));
    aside(task.id, task);
    return false;
  });
  const lost = new Set(setAside.map((x) => x.what).filter((id) => !seen.has(id)));

  const teacherUsage = field('teacherUsage', undefined);
  const state: ClassroomState = {
    providers,
    agents: agents.map((a) =>
      a.currentTaskId && !seen.has(a.currentTaskId) ? { ...a, currentTaskId: null } : a,
    ),
    tasks: tasks.map((task) => withoutLost(task, lost)),
    log,
    automations,
    studentOrder: field('studentOrder', fresh.studentOrder),
    // Sin saber qué nivel tenías, el que pregunta todo.
    permissions: field('permissions', { ...fresh.permissions, level: 'estricto' }),
    ...(teacherUsage ? { teacherUsage } : {}),
    // Un número apartado no se reutiliza: su rama y su carpeta siguen ahí.
    nextTaskNumber: Math.max(
      field('nextTaskNumber', 1),
      next([...seen, ...setAside.map((x) => x.what)], /^T(\d+)$/),
    ),
    nextLogId: Math.max(
      field('nextLogId', 1),
      next(
        log.map((l) => String(l.id)),
        /(\d+)$/,
      ),
    ),
    nextAutomationNumber: Math.max(
      field('nextAutomationNumber', 1),
      next(
        automations.map((a) => a.id),
        /(\d+)$/,
      ),
    ),
  };
  return { state: ClassroomStateSchema.parse(state), setAside };
}

/**
 * Una tarea que esperaba a otra que se ha apartado no puede saber si acabó: va
 * al baúl de ideas, y arranca solo si tú la mandas otra vez a la pizarra.
 */
function withoutLost(task: ClassroomState['tasks'][number], lost: ReadonlySet<string>) {
  if (!task.dependsOn.some((id) => lost.has(id))) return task;
  const dependsOn = task.dependsOn.filter((id) => !lost.has(id));
  return ['lista', 'bloqueada', 'programada'].includes(task.status)
    ? { ...task, dependsOn, status: 'idea' as const, scheduledAt: null, waitingReason: null }
    : { ...task, dependsOn };
}

function clean(saved: unknown): unknown {
  return isRecord(saved) ? dropDemoLeftovers(structuredClone(saved)) : saved;
}

function nameOf(item: unknown): string | null {
  return isRecord(item) && typeof item['id'] === 'string' && /^T\d+$/.test(item['id'])
    ? item['id']
    : null;
}

function next(ids: string[], pattern: RegExp): number {
  return ids.reduce((max, id) => Math.max(max, Number(pattern.exec(id)?.[1] ?? 0) + 1), 1);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
