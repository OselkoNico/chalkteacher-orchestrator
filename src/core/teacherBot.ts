import { touchedFiles, validateNewTask } from './engine';
import { STATUS_LABELS, type Budget, type ClassroomState, type NewTaskInput } from './types';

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
  step:
    | 'titulo'
    | 'descripcion'
    | 'terminado'
    | 'reparto'
    | 'archivos'
    | 'limites'
    | 'presupuesto'
    | 'confirmar';
  title: string;
  description: string;
  doneWhen: string;
  /** null: los que hagan falta en la zona. */
  files: string[] | null;
  limits: string;
  budget: Budget;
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
  '• «Nueva tarea» y preparamos juntos la ficha.',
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
const ASK_FILES =
  '¿Qué archivos puede tocar? Escríbelos separados por comas (p. ej. «src/login/Login.tsx, src/login/login.test.ts») o di «los que hagan falta».';
const ASK_LIMITS =
  '¿Hay algo que no deba hacer? Por ejemplo «no cambiar el diseño» o «no añadir dependencias». Si no, di «nada».';
const ASK_BUDGET =
  '¿Con cuánto esfuerzo? «Poco», «normal» o «mucho». Más esfuerzo: piensa más y gasta más tokens.';
const MIN_DESCRIPTION = 15;
const FILE_PATH = /^[\w./-]{1,120}$/;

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
    files: null,
    limits: '',
    budget: 'medio',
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
      const doneWhen = isWhatever(text) ? '' : text;
      const next: TaskDraft = { ...draft, step: 'reparto', doneWhen };
      if (next.providerId !== null && next.zone !== null) {
        return { reply: ASK_FILES, draft: { ...next, step: 'archivos' } };
      }
      return { reply: ASK_ASSIGNMENT, draft: next };
    }
    case 'reparto': {
      const parsed = parseAssignment(state, text, true);
      return {
        reply: ASK_FILES,
        draft: {
          ...draft,
          step: 'archivos',
          providerId: parsed.providerId ?? draft.providerId,
          assignedAgentId: parsed.assignedAgentId ?? draft.assignedAgentId,
          zone: parsed.zone ?? draft.zone,
        },
      };
    }
    case 'archivos': {
      if (/^(los que hagan falta|da igual|cualquiera|todos)\b/.test(normalize(text))) {
        return { reply: ASK_LIMITS, draft: { ...draft, step: 'limites', files: null } };
      }
      const files = text.split(/[,\s]+/).filter((f) => f !== '');
      if (files.length === 0 || files.length > 20 || !files.every((f) => FILE_PATH.test(f))) {
        return { reply: `No reconozco esas rutas. ${ASK_FILES}`, draft };
      }
      return { reply: ASK_LIMITS, draft: { ...draft, step: 'limites', files } };
    }
    case 'limites': {
      const limits = /^(nada|ninguno|ninguna|no)$/.test(normalize(text)) ? '' : text;
      return { reply: ASK_BUDGET, draft: { ...draft, step: 'presupuesto', limits } };
    }
    case 'presupuesto': {
      const budget = parseBudget(text);
      if (!budget) return { reply: ASK_BUDGET, draft };
      const next: TaskDraft = { ...draft, step: 'confirmar', budget };
      return {
        reply: `${cardSummary(state, next)}\n\n¿La apunto en la pizarra? (sí / cancela)`,
        draft: next,
      };
    }
    case 'confirmar': {
      if (/^(si|vale|ok|adelante|apuntala)\b/.test(normalize(text)))
        return finishDraft(state, draft);
      return { reply: 'Dime «sí» para apuntarla o «cancela» para olvidarla.', draft };
    }
  }
}

function isWhatever(text: string): boolean {
  return /^(da igual|no se|nada)\b/.test(normalize(text));
}

const BUDGET_WORDS: Record<Budget, string> = { bajo: 'poco', medio: 'normal', alto: 'mucho' };

function parseBudget(text: string): Budget | null {
  const plain = normalize(text);
  if (/\b(poco|bajo|barato)\b/.test(plain)) return 'bajo';
  if (/\b(mucho|alto)\b/.test(plain)) return 'alto';
  if (/\b(normal|medio|da igual)\b/.test(plain)) return 'medio';
  return null;
}

function defaultProvider(state: ClassroomState): string {
  return state.providers.some((p) => p.id === 'codex') ? 'codex' : (state.providers[0]?.id ?? '');
}

/** La ficha tal como quedará en la pizarra, para que la confirmes. */
function cardSummary(state: ClassroomState, draft: TaskDraft): string {
  const providerId = draft.providerId ?? defaultProvider(state);
  const agent = state.agents.find((a) => a.id === draft.assignedAgentId);
  const provider = state.providers.find((p) => p.id === providerId);
  const who = agent ? `${agent.name}` : `el primero libre de ${provider?.name ?? providerId}`;
  return [
    'Esta es la ficha:',
    `• Título: ${draft.title}`,
    `• Qué hay que hacer: ${draft.description}`,
    `• Terminada cuando: ${draft.doneWhen || 'sin criterio'}`,
    `• Para: ${who}, zona «${draft.zone ?? 'general'}»`,
    `• Archivos: ${draft.files ? draft.files.join(', ') : 'los que hagan falta en la zona'}`,
    `• Límites: ${draft.limits || 'ninguno'}`,
    `• Esfuerzo: ${BUDGET_WORDS[draft.budget]}`,
  ].join('\n');
}

function finishDraft(state: ClassroomState, draft: TaskDraft): TeacherAnswer {
  const providerId = draft.providerId ?? defaultProvider(state);
  const zone = draft.zone ?? 'general';
  const input: NewTaskInput = {
    title: draft.title,
    description: draft.description,
    doneWhen: draft.doneWhen,
    limits: draft.limits,
    budget: draft.budget,
    ...(draft.files ? { files: draft.files } : {}),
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
  const who = agent ? `${agent.name}` : `la sección de ${provider?.name ?? providerId}`;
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
      ? `${agent.name}: ${task.id} «${task.title}» (${task.progress} %)`
      : `${agent.name}: libre`;
  });
  const waiting = state.tasks.filter((t) => t.status === 'bloqueada');
  const review = state.tasks.filter((t) => t.status === 'en_revision');
  if (waiting.length > 0) lines.push(`Esperando: ${waiting.map((t) => t.id).join(', ')}`);
  if (review.length > 0) lines.push(`Para revisar: ${review.map((t) => t.id).join(', ')}`);
  return lines.join('\n');
}

function filesSummary(state: ClassroomState): string {
  // Lo entregado sin aprobar sigue siendo de ese alumno hasta que lo apruebes o descartes.
  const lines = state.tasks
    .filter((t) => (t.status === 'en_marcha' || t.status === 'en_revision') && !t.discarded)
    .map((task) => {
      const agent = state.agents.find((a) => a.id === task.agentId);
      const files = touchedFiles(task).join(', ');
      return task.status === 'en_revision'
        ? `${agent?.name ?? '?'} (${task.id}, entregada sin aprobar): ${files}`
        : `${agent?.name ?? '?'}: ${files}`;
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
