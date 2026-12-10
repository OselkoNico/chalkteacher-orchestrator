import { STATUS_LABELS, type ClassroomState } from './types';

/**
 * Lo que el chat del profesor contesta con código, sin preguntar al modelo ni
 * gastar tokens (las frases que reconoce isLocalCommand, en teacherBrain.ts).
 * Igual que el profesor, el código no ejecuta nada: devuelve una orden y la
 * app la pasa por el motor, que la vuelve a validar.
 */

export type LocalCommand =
  { type: 'approve'; taskId: string } | { type: 'activateIdea'; taskId: string };

export interface LocalAnswer {
  reply: string;
  command?: LocalCommand;
}

export const HELP_TEXT = [
  'Cuéntame qué quieres hacer en el proyecto y preparamos juntos la ficha de la tarea.',
  'Sin gastar tokens también entiendo:',
  '• «¿Cómo va?» para ver qué hace cada alumno.',
  '• «Aprueba T1» o «Activa T4».',
  '• «¿Qué archivos tocan?» para ver los archivos en uso.',
].join('\n');

export function answerLocally(state: ClassroomState, message: string): LocalAnswer {
  const plain = normalize(message);
  if (plain === '') return { reply: '¿Me decías algo?' };

  const approve = /^aprueba\s+(t\d+)$/.exec(plain);
  if (approve?.[1]) return approveFromChat(state, approve[1].toUpperCase());

  const activate = /^activa\s+(t\d+)$/.exec(plain);
  if (activate?.[1]) return activateFromChat(state, activate[1].toUpperCase());

  if (/^(que archivos tocan|archivos)$/.test(plain)) return { reply: filesSummary(state) };
  if (/^(como va|estado|resumen|que hacen)$/.test(plain)) return { reply: classSummary(state) };
  return { reply: HELP_TEXT };
}

function approveFromChat(state: ClassroomState, taskId: string): LocalAnswer {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return { reply: `No encuentro ${taskId} en la pizarra.` };
  if (task.status !== 'en_revision') {
    return { reply: `${taskId} está «${STATUS_LABELS[task.status]}», no en revisión.` };
  }
  return { reply: `Apruebo ${taskId}.`, command: { type: 'approve', taskId } };
}

function activateFromChat(state: ClassroomState, taskId: string): LocalAnswer {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return { reply: `No encuentro ${taskId} en la pizarra.` };
  if (task.status !== 'idea') return { reply: `${taskId} no es una idea.` };
  return { reply: `Activo la idea ${taskId}.`, command: { type: 'activateIdea', taskId } };
}

function classSummary(state: ClassroomState): string {
  const lines = state.agents.map((agent) => {
    const task = state.tasks.find((t) => t.id === agent.currentTaskId);
    return task ? `${agent.name}: ${task.id} «${task.title}»` : `${agent.name}: libre`;
  });
  const waiting = state.tasks.filter((t) => t.status === 'bloqueada');
  const review = state.tasks.filter((t) => t.status === 'en_revision' && !t.discarded);
  if (waiting.length > 0) lines.push(`Esperando: ${waiting.map((t) => t.id).join(', ')}`);
  if (review.length > 0) lines.push(`Para revisar: ${review.map((t) => t.id).join(', ')}`);
  return lines.join('\n');
}

function filesSummary(state: ClassroomState): string {
  // Lo entregado sin aprobar sigue siendo de ese alumno hasta que lo apruebes o descartes.
  const lines = state.tasks
    .filter(
      (t) =>
        (t.status === 'en_marcha' || t.status === 'en_revision') &&
        !t.discarded &&
        t.files.length > 0,
    )
    .map((task) => {
      const agent = state.agents.find((a) => a.id === task.agentId);
      const files = task.files.join(', ');
      return task.status === 'en_revision'
        ? `${agent?.name ?? '?'} (${task.id}, entregada sin aprobar): ${files}`
        : `${agent?.name ?? '?'}: ${files}`;
    });
  return lines.length > 0 ? lines.join('\n') : 'Ahora mismo nadie está tocando archivos.';
}

/** Minúsculas, sin tildes y sin signos de interrogación, exclamación o punto. */
function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[¿?¡!.]/g, '')
    .toLowerCase()
    .trim();
}
