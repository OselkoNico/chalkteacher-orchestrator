import { isRealProvider } from './live';

/**
 * Limpia un aula guardada por una versión con modo demo (alumnos simulados).
 * Se aplica al JSON tal cual sale de SQLite, antes de validarlo, porque lo que
 * delata la demo (`speed` y `real` en los alumnos, `real` en las tareas) ya no
 * existe en el esquema. Un aula de ahora la deja igual.
 *
 * - Fuera las IAs sin CLI (las que se añadían con un alumno falso) y sus alumnos y tareas.
 * - Fuera las tareas que hizo o estaba haciendo un alumno simulado, y las del aula de ejemplo.
 * - Las que aún no habían empezado van al baúl de ideas: ahora las haría un CLI de verdad,
 *   y eso solo debe pasar si tú las activas.
 */
export function dropDemoLeftovers(raw: unknown): unknown {
  if (!isRecord(raw) || !Array.isArray(raw['agents']) || !Array.isArray(raw['tasks'])) return raw;
  // Descartadas que se quedaron «en revisión» (antes de que descartar las sacara de ahí).
  for (const task of raw['tasks']) {
    if (isRecord(task) && task['discarded'] === true && task['status'] === 'en_revision') {
      task['status'] = 'idea';
    }
  }
  const legacy = raw['agents'].some(
    (agent) => isRecord(agent) && ('speed' in agent || 'real' in agent),
  );
  if (!legacy) return raw;

  const providers = Array.isArray(raw['providers'])
    ? raw['providers'].filter((p) => isRecord(p) && isRealProvider(String(p['id'])))
    : raw['providers'];
  const realTask = (task: unknown) => isRecord(task) && task['real'] === true;
  const tasks = raw['tasks'].filter((task) => {
    if (!isRecord(task) || !isRealProvider(String(task['providerId']))) return false;
    if (realTask(task)) return true;
    if (task['agentId'] !== null && task['agentId'] !== undefined) return false;
    if (STARTED.has(String(task['status']))) return false;
    return !DEMO_TASKS.has(`${String(task['id'])} ${String(task['title'])}`);
  });
  const kept = new Set(tasks.map((t) => (isRecord(t) ? String(t['id']) : '')));

  return {
    ...raw,
    providers,
    agents: raw['agents']
      .filter((a) => isRecord(a) && isRealProvider(String(a['providerId'])))
      .map((a) => {
        const agent = a as Record<string, unknown>;
        const current = agent['currentTaskId'];
        return typeof current === 'string' && !kept.has(current)
          ? { ...agent, currentTaskId: null }
          : agent;
      }),
    tasks: tasks.map((t) => {
      const task = t as Record<string, unknown>;
      const dependsOn = Array.isArray(task['dependsOn'])
        ? task['dependsOn'].filter((id) => kept.has(String(id)))
        : task['dependsOn'];
      if (realTask(task) || !WAITING.has(String(task['status']))) return { ...task, dependsOn };
      return { ...task, dependsOn, status: 'idea', scheduledAt: null, waitingReason: null };
    }),
  };
}

/** Estados en los que un alumno ya había cogido la tarea. */
const STARTED = new Set(['en_marcha', 'en_revision', 'terminada']);
/** Estados que, con alumnos de verdad, arrancarían solos. */
const WAITING = new Set(['lista', 'bloqueada', 'programada']);
/** Las tareas del aula de ejemplo de la demo, por número y título. */
const DEMO_TASKS = new Set([
  'T1 Texto de portada del porfolio',
  'T2 Ficha de Gestión de Pacientes',
  'T3 Revisar el cambio de la portada',
  'T4 Modo oscuro para la pizarra',
  'T5 Actualizar dependencias',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
