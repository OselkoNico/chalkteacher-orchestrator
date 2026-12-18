import { STATUS_LABELS, type ClassroomState } from './types';
import { t } from '../i18n';
import { studentName } from './avatars';
import { taskDoer } from './engine';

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

export const HELP_TEXT = t.localCommands.help;

const s = t.localCommands;

export function answerLocally(state: ClassroomState, message: string): LocalAnswer {
  const plain = normalize(message);
  if (plain === '') return { reply: s.empty };

  const approve = /^(?:aprueba|approve)\s+(t\d+)$/.exec(plain);
  if (approve?.[1]) return approveFromChat(state, approve[1].toUpperCase());

  const activate = /^(?:activa|activate)\s+(t\d+)$/.exec(plain);
  if (activate?.[1]) return activateFromChat(state, activate[1].toUpperCase());

  if (/^(que archivos tocan|archivos|which files do they touch|files)$/.test(plain))
    return { reply: filesSummary(state) };
  if (
    /^(como va|estado|resumen|que hacen|hows it going|how is it going|status|summary)$/.test(plain)
  )
    return { reply: classSummary(state) };
  return { reply: HELP_TEXT };
}

function approveFromChat(state: ClassroomState, taskId: string): LocalAnswer {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return { reply: s.notFound(taskId) };
  if (task.status !== 'en_revision') {
    return { reply: s.notInReview(taskId, STATUS_LABELS[task.status]) };
  }
  return { reply: s.approving(taskId), command: { type: 'approve', taskId } };
}

function activateFromChat(state: ClassroomState, taskId: string): LocalAnswer {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return { reply: s.notFound(taskId) };
  if (task.discarded || task.status !== 'idea') return { reply: s.notAnIdea(taskId) };
  if (!state.providers.some((p) => p.id === task.providerId))
    return { reply: s.needsProvider(taskId) };
  return { reply: s.activating(taskId), command: { type: 'activateIdea', taskId } };
}

function classSummary(state: ClassroomState): string {
  const lines = state.agents.map((agent) => {
    const task = state.tasks.find((t) => t.id === agent.currentTaskId);
    const name = studentName(agent);
    return task ? s.onTask(name, task.id, task.title) : s.free(name);
  });
  const waiting = state.tasks.filter((t) => t.status === 'bloqueada');
  const review = state.tasks.filter((t) => t.status === 'en_revision' && !t.discarded);
  if (waiting.length > 0) lines.push(s.waiting(waiting.map((x) => x.id).join(', ')));
  if (review.length > 0) lines.push(s.toReview(review.map((x) => x.id).join(', ')));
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
      const who = taskDoer(state, task)?.name ?? '?';
      const files = task.files.join(', ');
      return task.status === 'en_revision'
        ? s.deliveredFiles(who, task.id, files)
        : `${who}: ${files}`;
    });
  return lines.length > 0 ? lines.join('\n') : s.noFiles;
}

/** Minúsculas, sin tildes y sin signos de interrogación, exclamación o punto. */
function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[¿?¡!.']/g, '')
    .toLowerCase()
    .trim();
}
