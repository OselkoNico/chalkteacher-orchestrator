import { touchedFiles, validateNewTask } from './engine';
import { STATUS_LABELS, type ClassroomState, type NewTaskInput } from './types';

/**
 * El Profesor Búho simulado. Entiende unas pocas órdenes escritas en el chat y
 * contesta con texto fijo. Más adelante lo sustituirá un modelo real, pero la
 * forma de hablar con el motor (devolver una orden) seguirá siendo la misma:
 * el profesor propone y el motor valida y ejecuta.
 */

export type TeacherCommand =
  | { type: 'createTask'; input: NewTaskInput }
  | { type: 'approve'; taskId: string }
  | { type: 'activateIdea'; taskId: string };

export interface TeacherAnswer {
  reply: string;
  command?: TeacherCommand;
}

export const HELP_TEXT = [
  'Soy un profesor simulado: entiendo estas órdenes.',
  '• «¿Cómo va?» para ver qué hace cada alumno.',
  '• «Nueva tarea: arreglar el login para Codex en login» (IA o alumno y zona son opcionales).',
  '• «Aprueba T1» o «Activa T4».',
  '• «¿Qué archivos tocan?» para ver los archivos en uso.',
].join('\n');

export function answerTeacher(state: ClassroomState, message: string): TeacherAnswer {
  const text = message.trim();
  const plain = normalize(text);

  if (plain === '') return { reply: '¿Me decías algo?' };
  if (/^(hola|buenas|hey)\b/.test(plain)) {
    return { reply: `¡Hola! ${HELP_TEXT}` };
  }
  if (/\b(ayuda|que puedes|que sabes)\b/.test(plain)) {
    return { reply: HELP_TEXT };
  }

  const newTask = /^(?:nueva tarea|tarea)\s*:?\s+(.+)$/i.exec(text);
  if (newTask?.[1]) return createTaskFromChat(state, newTask[1]);

  const approve = /\baprueba\s+(t\d+)\b/.exec(plain);
  if (approve?.[1]) return approveFromChat(state, approve[1].toUpperCase());

  const activate = /\bactiva\s+(t\d+)\b/.exec(plain);
  if (activate?.[1]) return activateFromChat(state, activate[1].toUpperCase());

  if (/\b(archivos|ficheros|que tocan)\b/.test(plain)) return { reply: filesSummary(state) };
  if (/\b(como va|estado|resumen|que hacen)\b/.test(plain)) return { reply: classSummary(state) };

  return { reply: `No te he entendido. ${HELP_TEXT}` };
}

// ---------------------------------------------------------------------------

function createTaskFromChat(state: ClassroomState, rest: string): TeacherAnswer {
  let title = rest.trim();
  let zone = 'general';

  // «… en <zona>» al final del texto.
  const zoneMatch = /\s+en\s+([\p{L}\p{N}_-]+)\s*$/iu.exec(title);
  if (zoneMatch?.[1]) {
    zone = zoneMatch[1].toLowerCase();
    title = title.slice(0, zoneMatch.index).trim();
  }

  // «… para <IA o alumno>» al final del texto.
  let providerId = state.providers.some((p) => p.id === 'codex')
    ? 'codex' // Codex implementa por defecto.
    : (state.providers[0]?.id ?? '');
  let assignedAgentId: string | null = null;
  let target = '';

  const forMatch = /\s+para\s+([\p{L}\p{N} .-]+?)\s*$/iu.exec(title);
  if (forMatch?.[1]) {
    const wanted = normalize(forMatch[1]);
    const provider = state.providers.find((p) => normalize(p.name) === wanted);
    const agent = state.agents.find((a) => normalize(a.name) === wanted);
    if (provider) {
      providerId = provider.id;
      title = title.slice(0, forMatch.index).trim();
      target = `la sección de ${provider.name}`;
    } else if (agent) {
      providerId = agent.providerId;
      assignedAgentId = agent.id;
      title = title.slice(0, forMatch.index).trim();
      target = `${agent.animal} ${agent.name}`;
    }
  }

  const input: NewTaskInput = {
    title,
    providerId,
    assignedAgentId,
    dependsOn: [],
    zone,
    start: 'ahora',
    scheduledAt: null,
  };
  const check = validateNewTask(state, input);
  if (!check.ok) return { reply: `No puedo apuntarla: ${check.errors.join('; ')}.` };

  const providerName = state.providers.find((p) => p.id === providerId)?.name ?? providerId;
  return {
    reply: `Apuntado en la pizarra: «${title}» para ${target || `la sección de ${providerName}`}, zona «${zone}».`,
    command: { type: 'createTask', input },
  };
}

function approveFromChat(state: ClassroomState, taskId: string): TeacherAnswer {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return { reply: `No encuentro ${taskId} en la pizarra.` };
  if (task.status !== 'en_revision') {
    return { reply: `${taskId} está «${STATUS_LABELS[task.status]}», no en revisión.` };
  }
  return { reply: `Aprobada ${taskId}.`, command: { type: 'approve', taskId } };
}

function activateFromChat(state: ClassroomState, taskId: string): TeacherAnswer {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return { reply: `No encuentro ${taskId} en la pizarra.` };
  if (task.status !== 'idea') return { reply: `${taskId} no es una idea.` };
  return { reply: `Activo la idea ${taskId}.`, command: { type: 'activateIdea', taskId } };
}

function classSummary(state: ClassroomState): string {
  const lines = state.agents.map((agent) => {
    const task = state.tasks.find((t) => t.id === agent.currentTaskId);
    return task
      ? `${agent.animal} ${agent.name}: ${task.id} «${task.title}» (${task.progress} %)`
      : `${agent.animal} ${agent.name}: libre`;
  });
  const waiting = state.tasks.filter((t) => t.status === 'bloqueada');
  const review = state.tasks.filter((t) => t.status === 'en_revision');
  if (waiting.length > 0) lines.push(`Esperando: ${waiting.map((t) => t.id).join(', ')}`);
  if (review.length > 0) lines.push(`Para revisar: ${review.map((t) => t.id).join(', ')}`);
  return lines.join('\n');
}

function filesSummary(state: ClassroomState): string {
  const lines = state.tasks
    .filter((t) => t.status === 'en_marcha')
    .map((task) => {
      const agent = state.agents.find((a) => a.id === task.agentId);
      return `${agent?.animal ?? ''} ${agent?.name ?? '?'}: ${touchedFiles(task).join(', ')}`;
    });
  return lines.length > 0 ? lines.join('\n') : 'Ahora mismo nadie está tocando archivos.';
}

/** Minúsculas, sin tildes y sin signos de interrogación o exclamación. */
function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[¿?¡!]/g, '')
    .toLowerCase()
    .trim();
}
