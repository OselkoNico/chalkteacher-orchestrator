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

/** Una tarea a medio construir en la conversación con el profesor. */
export interface TaskDraft {
  step: 'titulo' | 'descripcion' | 'terminado' | 'reparto';
  title: string;
  description: string;
  doneWhen: string;
  providerId: string | null;
  assignedAgentId: string | null;
  zone: string | null;
}

export interface TeacherAnswer {
  reply: string;
  command?: TeacherCommand;
  /** Si sigue construyendo una tarea, el borrador para el siguiente mensaje. */
  draft?: TaskDraft;
}

export const HELP_TEXT = [
  'Soy un profesor simulado: entiendo estas órdenes.',
  '• «Nueva tarea» y te pregunto el título, qué hay que hacer, cuándo está terminada y para quién.',
  '• «¿Cómo va?» para ver qué hace cada alumno.',
  '• «Aprueba T1» o «Activa T4».',
  '• «¿Qué archivos tocan?» para ver los archivos en uso.',
].join('\n');

const ASK_TITLE = '¿Cómo la llamamos? Dame un título corto.';
const ASK_DESCRIPTION =
  '¿Qué hay que hacer exactamente? Cuéntamelo con detalle: qué cambiar, dónde y cómo sabremos que está bien.';
const ASK_DONE_WHEN =
  '¿Cómo sabremos que está terminada? Por ejemplo «las pruebas pasan y el botón funciona en Safari». Si no lo tienes claro, di «da igual».';
const ASK_ASSIGNMENT =
  '¿Quién la hace y en qué zona del proyecto? Por ejemplo «para Codex en login» o «para Zorro en pacientes». Si te da igual, di «da igual».';
const MIN_DESCRIPTION = 15;

export function answerTeacher(
  state: ClassroomState,
  message: string,
  draft?: TaskDraft,
): TeacherAnswer {
  const text = message.trim();
  const plain = normalize(text);

  if (draft) {
    if (/^(cancela|cancelar|olvidalo|dejalo)\b/.test(plain)) {
      return { reply: 'Vale, olvidamos esa tarea.' };
    }
    return continueDraft(state, draft, text);
  }

  if (plain === '') return { reply: '¿Me decías algo?' };
  if (/^(hola|buenas|hey)\b/.test(plain)) {
    return { reply: `¡Hola! ${HELP_TEXT}` };
  }
  if (/\b(ayuda|que puedes|que sabes)\b/.test(plain)) {
    return { reply: HELP_TEXT };
  }

  const newTask = /^(?:nueva tarea|crea una tarea|quiero una tarea|tarea)\s*:?\s*(.*)$/i.exec(text);
  if (newTask) return startDraft(state, newTask[1] ?? '');

  const approve = /\baprueba\s+(t\d+)\b/.exec(plain);
  if (approve?.[1]) return approveFromChat(state, approve[1].toUpperCase());

  const activate = /\bactiva\s+(t\d+)\b/.exec(plain);
  if (activate?.[1]) return activateFromChat(state, activate[1].toUpperCase());

  if (/\b(archivos|ficheros|que tocan)\b/.test(plain)) return { reply: filesSummary(state) };
  if (/\b(como va|estado|resumen|que hacen)\b/.test(plain)) return { reply: classSummary(state) };

  return { reply: `No te he entendido. ${HELP_TEXT}` };
}

// ---------------------------------------------------------------------------
// Construir una tarea conversando
// ---------------------------------------------------------------------------

function startDraft(state: ClassroomState, rest: string): TeacherAnswer {
  const empty: TaskDraft = {
    step: 'titulo',
    title: '',
    description: '',
    doneWhen: '',
    providerId: null,
    assignedAgentId: null,
    zone: null,
  };
  if (rest.trim() === '') return { reply: `Vamos a prepararla. ${ASK_TITLE}`, draft: empty };
  return continueDraft(state, empty, rest);
}

function continueDraft(state: ClassroomState, draft: TaskDraft, text: string): TeacherAnswer {
  switch (draft.step) {
    case 'titulo': {
      // El título puede traer ya el reparto: «arreglar el login para Codex en login».
      const parsed = parseAssignment(state, text);
      const title = parsed.rest;
      if (title.length < 3)
        return { reply: `Necesito un título algo más largo. ${ASK_TITLE}`, draft };
      return {
        reply: `Apunto «${title}». ${ASK_DESCRIPTION}`,
        draft: {
          ...draft,
          step: 'descripcion',
          title,
          providerId: parsed.providerId ?? draft.providerId,
          assignedAgentId: parsed.assignedAgentId ?? draft.assignedAgentId,
          zone: parsed.zone ?? draft.zone,
        },
      };
    }
    case 'descripcion': {
      if (text.length < MIN_DESCRIPTION) {
        return {
          reply: 'Cuéntame un poco más, que el alumno sepa qué hacer sin preguntarte.',
          draft,
        };
      }
      return { reply: ASK_DONE_WHEN, draft: { ...draft, step: 'terminado', description: text } };
    }
    case 'terminado': {
      const doneWhen = /^da igual\b/.test(normalize(text)) ? '' : text;
      const next: TaskDraft = { ...draft, step: 'reparto', doneWhen };
      if (next.providerId !== null && next.zone !== null) return finishDraft(state, next);
      return { reply: ASK_ASSIGNMENT, draft: next };
    }
    case 'reparto': {
      const parsed = parseAssignment(state, text, true);
      return finishDraft(state, {
        ...draft,
        providerId: parsed.providerId ?? draft.providerId,
        assignedAgentId: parsed.assignedAgentId ?? draft.assignedAgentId,
        zone: parsed.zone ?? draft.zone,
      });
    }
  }
}

function finishDraft(state: ClassroomState, draft: TaskDraft): TeacherAnswer {
  const providerId =
    draft.providerId ??
    (state.providers.some((p) => p.id === 'codex') ? 'codex' : (state.providers[0]?.id ?? ''));
  const zone = draft.zone ?? 'general';
  const input: NewTaskInput = {
    title: draft.title,
    description: draft.description,
    doneWhen: draft.doneWhen,
    providerId,
    assignedAgentId: draft.assignedAgentId,
    dependsOn: [],
    zone,
    start: 'ahora',
    scheduledAt: null,
  };
  const check = validateNewTask(state, input);
  if (!check.ok) return { reply: `No puedo apuntarla: ${check.errors.join('; ')}.` };

  const agent = state.agents.find((a) => a.id === draft.assignedAgentId);
  const provider = state.providers.find((p) => p.id === providerId);
  const who = agent
    ? `${agent.animal} ${agent.name}`
    : `la sección de ${provider?.name ?? providerId}`;
  return {
    reply: `Apuntado en la pizarra: «${draft.title}» para ${who}, zona «${zone}». En cuanto haya alguien libre, empieza.`,
    command: { type: 'createTask', input },
  };
}

interface Assignment {
  rest: string;
  providerId?: string;
  assignedAgentId?: string;
  zone?: string;
}

/**
 * Busca «para <IA o alumno>» y «en <zona>». En un título solo se miran al
 * final del texto, para no comerse palabras del propio título; en la
 * respuesta a «¿quién y dónde?» se buscan en cualquier sitio.
 */
const ZONE_AT_END = /\s+en\s+([\p{L}\p{N}_-]+)\s*$/iu;
const ZONE_ANYWHERE = /(?:^|\s)en\s+([\p{L}\p{N}_-]+)/iu;
const FOR_AT_END = /(?:^|\s+)para\s+([\p{L}\p{N} .-]+?)\s*$/iu;

function parseAssignment(state: ClassroomState, text: string, anywhere = false): Assignment {
  let rest = text.trim();
  const result: Assignment = { rest };

  const zoneMatch = (anywhere ? ZONE_ANYWHERE : ZONE_AT_END).exec(rest);
  if (zoneMatch?.[1]) {
    result.zone = zoneMatch[1].toLowerCase();
    rest = rest.replace(zoneMatch[0], ' ').trim();
  }

  // Quitada la zona, «para …» queda al final del texto.
  const forMatch = FOR_AT_END.exec(rest);
  if (forMatch?.[1]) {
    const wanted = normalize(forMatch[1]);
    const provider = state.providers.find((p) => normalize(p.name) === wanted);
    const agent = state.agents.find((a) => normalize(a.name) === wanted);
    if (provider) {
      result.providerId = provider.id;
      rest = rest.replace(forMatch[0], '').trim();
    } else if (agent) {
      result.providerId = agent.providerId;
      result.assignedAgentId = agent.id;
      rest = rest.replace(forMatch[0], '').trim();
    }
  }
  result.rest = rest;
  return result;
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
