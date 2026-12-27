import {
  RunResultSchema,
  LiveEventSchema,
  addUsage,
  isRealProvider,
  type FeedItem,
  type RealProvider,
} from './live';
import { studentCatalog, studentName } from './avatars';
import { commandOutcome, nextPhase, recordCheck, testRun } from './delivery';
import { GATE_TOOL, neverAllowed, PermissionRequestSchema } from './permissions';
import {
  acceptProposal,
  autoDecision,
  dismissProposal,
  noteApproval,
  PermissionLevelSchema,
  removeRule,
  LEVEL_LABELS,
} from './policy';
import {
  feedbackFor,
  MAX_COMMENTS,
  ReviewCommentSchema,
  SnapshotSchema,
  withCheckpoint,
} from './review';
import { z } from 'zod';
import {
  AutomationTemplateSchema,
  cronProblem,
  MAX_AUTOMATIONS,
  nextRunAt,
  type Automation,
  type AutomationTemplate,
} from './automations';
import { cronLabel } from './cron';
import {
  OpinionSchema,
  FileChangeSchema,
  NewTaskInputSchema,
  TEACHER_SEAT,
  type Agent,
  type ClassroomState,
  type LogKind,
  type Task,
  type Usage,
} from './types';
import { t } from '../i18n';

/**
 * El motor del aula: funciones puras que reciben el estado y una acción y
 * devuelven el estado nuevo. Aquí no hay modelos de IA: el reparto lo decide
 * este código, así que esperar no gasta ni una llamada ni un token.
 */

import { canWait } from './coordination';
import { formatReset, limitPause, NO_LIMITS, type LimitsSnapshot } from './limits';
export type Action =
  | { type: 'wait'; taskId: string; dependency: string; now: number }
  | { type: 'teacherUsage'; now: number; agent: string; usage: Usage; id: string }
  | { type: 'opinion'; taskId: string; now: number; report: unknown }
  | { type: 'tick'; now: number }
  /** Que empiece aunque su IA esté al límite de uso. */
  | { type: 'ignoreLimit'; taskId: string; now: number }
  | { type: 'priority'; taskId: string; now: number; value: number }
  | { type: 'reschedule'; automationId: string; now: number; cron: string; template?: unknown }
  | { type: 'createTask'; now: number; input: unknown }
  | { type: 'activateIdea'; now: number; taskId: string; providerId?: string | undefined }
  | { type: 'approve'; now: number; taskId: string; approval?: Task['approval'] }
  | { type: 'realActivity'; now: number; taskId: string; event: unknown }
  | { type: 'realFinished'; now: number; taskId: string; result: unknown }
  | {
      type: 'answerPermission';
      now: number;
      taskId: string;
      allow: boolean;
      /** Otra instrucción en vez de aprobar o denegar. */
      instruction?: string | undefined;
    }
  | { type: 'retryWith'; now: number; taskId: string; condition: string }
  | { type: 'realAsk'; now: number; taskId: string; request: unknown }
  /**
   * Un lote de lo que cuentan los alumnos, numerado. Lo ya aplicado se salta.
   * `approved`: permisos de este lote que tu nivel o una regla tuya ya aprobó.
   */
  | {
      type: 'realFeed';
      now: number;
      run: string;
      items: FeedItem[];
      approved?: Record<number, string>;
    }
  /** Un permiso en vivo que tu nivel o una regla tuya ha aprobado sin preguntarte. */
  | { type: 'realAutoApproved'; now: number; taskId: string; request: unknown; why: string }
  | { type: 'setPermissionLevel'; now: number; level: unknown }
  | { type: 'acceptRule'; now: number; key: string }
  | { type: 'dismissRule'; now: number; key: string }
  | { type: 'removeRule'; now: number; key: string }
  | { type: 'discard' | 'recover' | 'purge'; now: number; taskId: string }
  | { type: 'requestChanges'; now: number; taskId: string; feedback: string }
  /** Un comentario tuyo en una línea del diff de una entrega. */
  | { type: 'addReviewComment'; now: number; taskId: string; comment: unknown }
  | { type: 'removeReviewComment'; now: number; taskId: string; commentId: string }
  /**
   * La app ha devuelto la carpeta de la tarea a un punto de control. `saved`:
   * la foto de cómo estaba antes, si no coincidía con ninguna.
   */
  | {
      type: 'checkpointRestored';
      now: number;
      taskId: string;
      sha: string;
      changes: unknown;
      saved: unknown;
    }
  | { type: 'archive'; now: number; taskIds: string[] }
  /** Una ficha que se repite según un horario cron (src/core/automations.ts). */
  | { type: 'createAutomation'; now: number; input: unknown; cron: string }
  | { type: 'toggleAutomation'; now: number; automationId: string; enabled: boolean }
  /** Que cree su tarea ya, sin esperar a su hora. */
  | { type: 'runAutomation'; now: number; automationId: string }
  | { type: 'deleteAutomation'; now: number; automationId: string }
  | { type: 'setStudentOrder'; now: number; providerId: string; order: string[] }
  /** Tras cerrarse la app a mitad: seguir su sesión, o dejar la tarea en ideas. */
  | { type: 'resumeInterrupted'; now: number; taskId: string }
  | { type: 'abandonInterrupted'; now: number; taskId: string };

/** Máximo de entradas que guarda el registro, para que la memoria no crezca sin fin. */
export const MAX_LOG_ENTRIES = 200;

/**
 * `limits` y `signedOut`: lo que se sabe ahora de los límites de cada IA y qué
 * CLI no tienen la sesión iniciada. Son de tu cuenta: no se guardan con el aula.
 */
export function reducer(
  state: ClassroomState,
  action: Action,
  limits: LimitsSnapshot = NO_LIMITS,
  signedOut: readonly RealProvider[] = [],
): ClassroomState {
  // Trabajamos sobre una copia: el estado de entrada nunca se modifica.
  const draft = structuredClone(state);

  switch (action.type) {
    case 'setStudentOrder':
      setStudentOrder(draft, action.providerId, action.order);
      break;
    case 'tick':
      releaseScheduledTasks(draft, action.now);
      runDueAutomations(draft, action.now);
      break;
    case 'teacherUsage': {
      draft.teacherUsage ??= [];
      if (!draft.teacherUsage.some((x) => x.id === action.id))
        draft.teacherUsage.push({
          id: action.id,
          at: action.now,
          agent: action.agent,
          usage: action.usage,
        });
      return draft;
    }
    case 'opinion': {
      const task = draft.tasks.find((x) => x.id === action.taskId);
      const parsed = OpinionSchema.safeParse(action.report);
      if (!task || !parsed.success || !task.checkpoints.some((x) => x.sha === parsed.data.sha))
        break;
      task.opinion = parsed.data;
      if (parsed.data.usage && !task.measurements?.some((x) => x.id === 'review:' + action.now)) {
        task.measurements ??= [];
        task.measurements.push({
          id: 'review:' + action.now,
          at: action.now,
          agent: parsed.data.provider,
          usage: parsed.data.usage,
        });
      }
      break;
    }
    case 'wait': {
      const task = draft.tasks.find((x) => x.id === action.taskId);
      if (task && canWait(draft, task, action.dependency)) task.dependsOn.push(action.dependency);
      break;
    }
    case 'ignoreLimit': {
      const task = draft.tasks.find((x) => x.id === action.taskId);
      if (!task || !heldByAi(draft, task, limits, action.now, signedOut)) break;
      task.ignoreLimit = true;
      addLog(
        draft,
        action.now,
        'info',
        `${task.id} empieza aunque su IA esté al límite o sin sesión.`,
      );
      break;
    }
    case 'priority': {
      const task = draft.tasks.find(
        (x) =>
          x.id === action.taskId &&
          !x.archived &&
          ['lista', 'idea', 'programada', 'bloqueada'].includes(x.status),
      );
      if (task && Number.isInteger(action.value) && Math.abs(action.value) <= 10000)
        task.priority = action.value;
      break;
    }
    case 'reschedule': {
      const a = draft.automations.find((x) => x.id === action.automationId);
      if (a && !cronProblem(action.cron, action.now)) {
        if (action.template !== undefined) {
          const validated = AutomationTemplateSchema.safeParse(action.template);
          if (!validated.success || !validateNewTask(draft, taskInput(validated.data)).ok)
            return state;
          a.template = validated.data;
        }
        a.cron = action.cron;
        a.nextRunAt = nextRunAt(action.cron, action.now);
      }
      break;
    }
    case 'createAutomation':
      createAutomation(draft, action.input, action.cron, action.now);
      break;
    case 'toggleAutomation': {
      const automation = draft.automations.find((a) => a.id === action.automationId);
      if (!automation || automation.enabled === action.enabled) break;
      automation.enabled = action.enabled;
      // Al reanudarla, cuenta desde ahora: lo que tocó mientras estaba en pausa no se recupera.
      if (action.enabled) automation.nextRunAt = nextRunAt(automation.cron, action.now);
      addLog(
        draft,
        action.now,
        'info',
        `${action.enabled ? 'Reanudas' : 'Pausas'} la automatización ${automation.id} «${automation.template.title}».`,
      );
      break;
    }
    case 'runAutomation': {
      const automation = draft.automations.find((a) => a.id === action.automationId);
      if (automation) fireAutomation(draft, automation, action.now, false);
      break;
    }
    case 'deleteAutomation': {
      const automation = draft.automations.find((a) => a.id === action.automationId);
      if (!automation) break;
      draft.automations = draft.automations.filter((a) => a.id !== automation.id);
      addLog(
        draft,
        action.now,
        'info',
        `Borras la automatización ${automation.id} «${automation.template.title}». Sus tareas siguen.`,
      );
      break;
    }
    case 'createTask':
      createTask(draft, action.input, action.now);
      break;
    case 'activateIdea':
      activateIdea(draft, action.taskId, action.now, action.providerId);
      break;
    case 'approve':
      approveTask(draft, action.taskId, action.now, action.approval);
      break;
    case 'realActivity':
      realActivity(draft, action.taskId, action.event, action.now);
      break;
    case 'realFinished':
      realFinished(draft, action.taskId, action.result, action.now);
      break;
    case 'answerPermission':
      answerPermission(draft, action.taskId, action.allow, action.now, action.instruction);
      break;
    case 'realAsk':
      realAsk(draft, action.taskId, action.request, action.now);
      break;
    case 'realFeed':
      realFeed(draft, action.run, action.items, action.approved ?? {}, action.now);
      break;
    case 'realAutoApproved':
      realAutoApproved(draft, action.taskId, action.request, action.why, action.now);
      break;
    case 'setPermissionLevel': {
      const level = PermissionLevelSchema.safeParse(action.level);
      if (level.success && level.data !== draft.permissions.level) {
        draft.permissions.level = level.data;
        addLog(
          draft,
          action.now,
          'info',
          `Permisos de los alumnos: nivel ${LEVEL_LABELS[level.data]}.`,
        );
      }
      break;
    }
    case 'acceptRule': {
      const label = draft.permissions.proposals.find((p) => p.key === action.key)?.label;
      draft.permissions = acceptProposal(draft.permissions, action.key, action.now);
      if (label) addLog(draft, action.now, 'info', `Nueva regla: «${label}» ya no se pregunta.`);
      break;
    }
    case 'dismissRule':
      draft.permissions = dismissProposal(draft.permissions, action.key);
      break;
    case 'removeRule': {
      const label = draft.permissions.rules.find((r) => r.key === action.key)?.label;
      draft.permissions = removeRule(draft.permissions, action.key);
      if (label)
        addLog(draft, action.now, 'info', `Quitas la regla «${label}»: se vuelve a preguntar.`);
      break;
    }
    case 'retryWith':
      retryWith(draft, action.taskId, action.condition, action.now);
      break;
    case 'recover':
    case 'purge': {
      const task = draft.tasks.find((t) => t.id === action.taskId && t.discarded && t.trashFrom);
      if (!task || !task.trashFrom) break;
      if (action.type === 'recover') {
        task.status = task.trashFrom;
        task.archived = false;
        task.discarded = false;
      }
      delete task.trashFrom;
      break;
    }
    case 'discard':
      discardTask(draft, action.taskId, action.now);
      break;
    case 'requestChanges':
      requestChanges(draft, action.taskId, action.feedback, action.now);
      break;
    case 'addReviewComment':
      addReviewComment(draft, action.taskId, action.comment);
      break;
    case 'removeReviewComment': {
      const task = draft.tasks.find((t) => t.id === action.taskId);
      if (task) task.reviewComments = task.reviewComments.filter((c) => c.id !== action.commentId);
      break;
    }
    case 'checkpointRestored':
      checkpointRestored(draft, action, action.now);
      break;
    case 'archive':
      archiveTasks(draft, action.taskIds, action.now);
      break;
    case 'resumeInterrupted':
      resumeInterrupted(draft, action.taskId, action.now);
      break;
    case 'abandonInterrupted':
      abandonInterrupted(draft, action.taskId, action.now);
      break;
  }

  // Después de cualquier cambio, la app revisa la pizarra y reparte.
  dispatch(draft, action.now, limits, signedOut);
  return draft;
}

// ---------------------------------------------------------------------------
// Validación de tareas nuevas
// ---------------------------------------------------------------------------

export type ValidationResult = { ok: true } | { ok: false; errors: string[] };

/** Comprueba el formulario contra el esquema y contra el estado actual del aula. */
export function validateNewTask(state: ClassroomState, input: unknown): ValidationResult {
  const parsed = NewTaskInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((issue) => issue.message) };
  }
  const data = parsed.data;
  const errors: string[] = [];

  if (data.providerId !== '' && !state.providers.some((p) => p.id === data.providerId)) {
    errors.push('Esa IA no existe en el aula');
  }
  if (data.teacher) {
    // El profesor trabaja con su propia IA: no la coge ningún alumno.
    if (data.assignedAgentId !== null) errors.push('Una tarea del profesor no lleva alumno');
    if (!isRealProvider(data.providerId)) errors.push('El profesor solo trabaja con su CLI');
  } else if (data.assignedAgentId !== null) {
    const agent = state.agents.find((a) => a.id === data.assignedAgentId);
    if (!agent) errors.push('Ese alumno no existe');
    else if (agent.providerId !== data.providerId) errors.push('Ese alumno no es de esa IA');
  }
  for (const depId of data.dependsOn) {
    if (!state.tasks.some((t) => t.id === depId && !t.discarded))
      errors.push(`La tarea ${depId} no existe`);
  }
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

function createTask(draft: ClassroomState, input: unknown, now: number): void {
  const check = validateNewTask(draft, input);
  if (!check.ok) {
    addLog(draft, now, 'info', `Tarea rechazada: ${check.errors.join('; ')}`);
    return;
  }
  // validateNewTask ya lo ha comprobado; parse no puede fallar aquí.
  const data = NewTaskInputSchema.parse(input);

  const id = `T${draft.nextTaskNumber}`;
  draft.nextTaskNumber += 1;

  const status =
    data.start === 'idea' ? 'idea' : data.start === 'programada' ? 'programada' : 'lista';

  const task: Task = {
    id,
    title: data.title,
    description: data.description ?? '',
    request: data.request || null,
    doneWhen: data.doneWhen ?? '',
    limits: data.limits ?? '',
    budget: data.budget ?? 'medio',
    gate: data.gate ? 'cerrada' : null,
    providerId: data.providerId,
    assignedAgentId: data.teacher ? null : data.assignedAgentId,
    agentId: null,
    teacher: data.teacher ?? null,
    status,
    dependsOn: [...new Set(data.dependsOn)],
    zone: data.zone,
    files: data.files ?? [],
    scheduledAt: data.start === 'programada' ? data.scheduledAt : null,
    progress: 0,
    branch: null,
    waitingReason: null,
    createdAt: now,
    usage: null,
    changes: [],
    summary: null,
    model: null,
    plan: null,
    archived: false,
    sessionId: null,
    permission: null,
    usageBefore: null,
    denied: null,
    discarded: false,
    resumes: 0,
    failure: null,
    attempts: 0,
    changesRequested: null,
    automationId: null,
    checkpoints: [],
    restoredTo: null,
    reviewComments: [],
    interruption: null,
    checks: [],
    phase: null,
    feed: null,
  };
  draft.tasks.push(task);

  const who = task.teacher
    ? 'para hacerla él mismo'
    : task.assignedAgentId
      ? `para ${agentName(draft, task.assignedAgentId)}`
      : task.providerId
        ? `en la sección de ${providerName(draft, task.providerId)}`
        : 'sin IA todavía';
  addLog(draft, now, 'info', `El profesor escribe ${id} «${task.title}» ${who} (${status}).`);
}

// ---------------------------------------------------------------------------
// Acciones del profesor
// ---------------------------------------------------------------------------

function activateIdea(
  draft: ClassroomState,
  taskId: string,
  now: number,
  providerId?: string,
): void {
  const task = draft.tasks.find((t) => t.id === taskId);
  if (!task || task.discarded || task.status !== 'idea') return;
  // Una idea no tiene IA hasta que la mandas a la pizarra: entonces se elige.
  const chosen = providerId ?? task.providerId;
  if (!draft.providers.some((p) => p.id === chosen)) {
    addLog(draft, now, 'info', `${task.id} necesita una IA para ir a la pizarra.`);
    return;
  }
  if (chosen !== task.providerId) {
    task.providerId = chosen;
    const agent = draft.agents.find((a) => a.id === task.assignedAgentId);
    if (agent && agent.providerId !== chosen) task.assignedAgentId = null;
  }
  task.status = 'lista';
  task.failure = null;
  addLog(draft, now, 'info', `El profesor activa la idea ${task.id}.`);
}

function approveTask(
  draft: ClassroomState,
  taskId: string,
  now: number,
  approval?: Task['approval'],
): void {
  const task = draft.tasks.find((t) => t.id === taskId);
  if (!task || task.status !== 'en_revision') return;
  if (approval) task.approval = { commit: approval.commit, base: approval.base };
  task.status = 'terminada';
  task.reviewComments = [];
  addLog(draft, now, 'fin', `El profesor aprueba ${task.id}. Terminada.`);
}

/**
 * Elige qué animales salen como alumnos de una IA y en qué orden. Solo cambia
 * el retrato y el nombre de cada pupitre: ni su modelo, ni sus tareas.
 * Tiene que haber al menos tantos como alumnos tiene esa IA.
 */
function setStudentOrder(draft: ClassroomState, providerId: string, order: string[]): void {
  const catalog = studentCatalog(providerId);
  const seats = draft.agents.filter((a) => a.providerId === providerId);
  const valid =
    new Set(order).size === order.length &&
    order.length <= 30 &&
    order.length >= seats.length &&
    order.every((id) => catalog.some((c) => c.id === id));
  if (!valid) return;
  draft.studentOrder[providerId] = [...order];
  seats.forEach((agent, i) => {
    const pick = catalog.find((c) => c.id === order[i]);
    if (!pick) return;
    agent.animal = pick.id;
    agent.name = pick.name;
  });
}

// ---------------------------------------------------------------------------
// El paso del tiempo
// ---------------------------------------------------------------------------

/**
 * Las programadas pasan a «lista» cuando se cumple lo que esperan: su hora,
 * que terminen las tareas de las que dependen, o las dos cosas. Las que solo
 * esperan a otra tarea no tienen hora («Se activará cuando termine T3»).
 */
function releaseScheduledTasks(draft: ClassroomState, now: number): void {
  for (const task of draft.tasks) {
    if (task.status !== 'programada') continue;
    const timeReached = task.scheduledAt === null || task.scheduledAt <= now;
    const waitingFor = unfinishedDependencies(draft, task);
    if (task.scheduledAt === null && task.dependsOn.length === 0) continue;
    if (!timeReached || waitingFor.length > 0) continue;
    task.status = 'lista';
    addLog(
      draft,
      now,
      'info',
      task.scheduledAt === null
        ? `Ya ha terminado ${task.dependsOn.join(', ')}: ${task.id} pasa a la pizarra como lista.`
        : `Llega la hora de ${task.id}: pasa a la pizarra como lista.`,
    );
  }
}

/** Las tareas de las que depende y que aún no están terminadas. */
export function unfinishedDependencies(state: ClassroomState, task: Task): string[] {
  return task.dependsOn.filter(
    (depId) => state.tasks.find((t) => t.id === depId)?.status !== 'terminada',
  );
}

// ---------------------------------------------------------------------------
// El reparto
// ---------------------------------------------------------------------------

/**
 * Recorre las tareas en orden de creación y decide, para cada una que pueda
 * arrancar, si espera (y por qué) o qué alumno la coge. Un solo sitio decide
 * quién trabaja, así una tarea nunca se adjudica dos veces.
 */
export function dispatch(
  draft: ClassroomState,
  now: number,
  limits: LimitsSnapshot = NO_LIMITS,
  signedOut: readonly RealProvider[] = [],
): void {
  const pending = draft.tasks
    .filter((t) => t.status === 'lista' || t.status === 'bloqueada')
    .sort(
      (a, b) =>
        (b.priority ?? 0) - (a.priority ?? 0) ||
        a.createdAt - b.createdAt ||
        taskNumber(a) - taskNumber(b),
    );

  for (const task of pending) {
    const reason = waitingReasonFor(draft, task) ?? aiReason(draft, task, limits, now, signedOut);
    if (reason !== null) {
      if (task.status !== 'bloqueada' || task.waitingReason !== reason) {
        addLog(draft, now, 'espera', `${task.id} espera: ${reason}. Nadie se despierta.`);
      }
      task.status = 'bloqueada';
      task.waitingReason = reason;
      continue;
    }

    if (task.status === 'bloqueada') {
      addLog(draft, now, 'info', `${task.id} ya puede empezar.`);
    }
    task.status = 'lista';
    task.waitingReason = null;

    if (task.teacher) {
      // El profesor hace una cosa a la vez, como cualquier alumno.
      if (!teacherBusy(draft)) startTask(draft, task, null, now);
      continue;
    }
    const agent = findFreeAgent(draft, task);
    if (agent) startTask(draft, task, agent, now);
  }
}

/** Devuelve por qué una tarea no puede empezar todavía, o null si puede. */
function waitingReasonFor(state: ClassroomState, task: Task): string | null {
  const unfinished = unfinishedDependencies(state, task);
  if (unfinished.length > 0) return `depende de ${unfinished.join(', ')}`;

  const sameZone = state.tasks.find(
    (t) => t.id !== task.id && t.status === 'en_marcha' && t.zone === task.zone,
  );
  if (sameZone) return `la zona «${task.zone}» la está usando ${sameZone.id}`;

  return null;
}

/** Por qué no empieza si su IA no tiene sesión o está al límite de uso, o null si puede. */
function aiReason(
  state: ClassroomState,
  task: Task,
  limits: LimitsSnapshot,
  now: number,
  signedOut: readonly RealProvider[],
): string | null {
  if (task.ignoreLimit || !isRealProvider(task.providerId)) return null;
  if (signedOut.includes(task.providerId))
    return t.core.signedOut(providerName(state, task.providerId));
  const pause = limitPause(limits[task.providerId], now);
  if (!pause) return null;
  return t.core.limitReached(
    providerName(state, task.providerId),
    pause.resetsAt === null ? null : formatReset(pause.resetsAt, now),
  );
}

/** Si lo único que frena a esta tarea es su IA (sin sesión o al límite): entonces puedes empezarla igual. */
export function heldByAi(
  state: ClassroomState,
  task: Task,
  limits: LimitsSnapshot,
  now: number,
  signedOut: readonly RealProvider[] = [],
): boolean {
  return (
    task.status === 'bloqueada' &&
    waitingReasonFor(state, task) === null &&
    aiReason(state, task, limits, now, signedOut) !== null
  );
}

/** El profesor ya está haciendo una tarea suya. */
function teacherBusy(state: ClassroomState): boolean {
  return teacherTask(state) !== undefined;
}

/** Quién hace la tarea, para el registro: el profesor o su alumno. */
export function doerName(state: ClassroomState, task: Task): string {
  if (task.teacher) return task.teacher.name;
  return state.agents.find((a) => a.id === task.agentId)?.name ?? 'El alumno';
}

/** Quién hace la tarea, para la interfaz: su retrato y su nombre completo. null: nadie aún. */
export function taskDoer(
  state: ClassroomState,
  task: Task | undefined,
): { animal: string; name: string } | null {
  if (!task) return null;
  if (task.teacher) return { animal: task.teacher.animal, name: task.teacher.name };
  const agent = state.agents.find((a) => a.id === task.agentId);
  return agent ? { animal: agent.animal, name: studentName(agent) } : null;
}

function findFreeAgent(state: ClassroomState, task: Task): Agent | undefined {
  // Solo trabajan las IAs que tienen CLI (Claude Code y Codex).
  if (!isRealProvider(task.providerId)) return undefined;
  if (task.assignedAgentId !== null) {
    const agent = state.agents.find((a) => a.id === task.assignedAgentId);
    return agent && agent.currentTaskId === null ? agent : undefined;
  }
  // El primero libre de su IA, siguiendo el orden de los pupitres.
  return state.agents.find((a) => a.providerId === task.providerId && a.currentTaskId === null);
}

function startTask(draft: ClassroomState, task: Task, agent: Agent | null, now: number): void {
  task.startedAt = task.lastActivityAt = now;
  task.consecutiveFailures = 0;
  task.status = 'en_marcha';
  delete task.ignoreLimit;
  task.agentId = agent?.id ?? TEACHER_SEAT;
  task.branch = `tarea/${task.id.toLowerCase()}-${slugify(task.title).slice(0, 30)}`;
  task.failure = null;
  task.interruption = null;
  task.attempts += 1;
  // Cada vuelta empieza explorando y cuenta solo sus propias pruebas.
  task.phase = null;
  task.checks = [];
  // Con cambios pedidos sigue lo que ya tenía: su carpeta, su sesión y sus tokens.
  if (task.changesRequested !== null) {
    task.progress = 0;
    task.permission = null;
    task.usageBefore = task.usage;
  } else {
    // Los archivos y el progreso los irá contando el propio alumno.
    task.files = [];
    task.progress = 0;
    task.usage = null;
    task.changes = [];
    task.sessionId = null;
    task.plan = null;
    task.permission = null;
    task.checkpoints = [];
    task.restoredTo = null;
    task.reviewComments = [];
    task.usageBefore = null;
    task.denied = null;
  }
  if (agent) {
    agent.currentTaskId = task.id;
    agent.wakeCount += 1;
  }
  addLog(
    draft,
    now,
    'asignacion',
    `${doerName(draft, task)} coge ${task.id} en la rama ${task.branch}.`,
  );
}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

// --- Alumnos reales -------------------------------------------------------

/**
 * Aplica un lote de lo que cuentan los alumnos, en orden, de una sola vez: con
 * 5 alumnos a la vez el aula se copia una vez por lote y no una vez por línea.
 * Lo que la tarea ya tenía aplicado (mismo `run`, número menor o igual) se salta.
 */
function realFeed(
  draft: ClassroomState,
  run: string,
  items: FeedItem[],
  approved: Record<number, string>,
  now: number,
): void {
  for (const item of items) {
    const task = draft.tasks.find((t) => t.id === item.taskId);
    if (!task) continue;
    if (task.feed?.run === run && item.seq <= task.feed.seq) continue;
    task.feed = { run, seq: item.seq };
    if (item.type === 'evento') realActivity(draft, item.taskId, item.event, now);
    else if (item.type === 'fin') realFinished(draft, item.taskId, item.result, now);
    else {
      const why = approved[item.seq];
      if (why) realAutoApproved(draft, item.taskId, item.request, why, now);
      else realAsk(draft, item.taskId, item.request, now);
    }
  }
}

/** Lo que va contando el alumno real mientras trabaja. */
function realActivity(draft: ClassroomState, taskId: string, input: unknown, now: number): void {
  const event = LiveEventSchema.safeParse(input);
  const task = draft.tasks.find((t) => t.id === taskId);
  if (!event.success || !task || task.status !== 'en_marcha') return;

  task.lastActivityAt = now;
  if (event.data.kind === 'uso') task.usage = withBefore(task, event.data.usage);
  if (event.data.kind === 'modelo') task.model = event.data.model;
  if (event.data.kind === 'nivel') task.plan = event.data.plan;
  if (event.data.kind === 'sesion') task.sessionId = event.data.sessionId;
  // La fase y las pruebas salen de sus herramientas: sin preguntar al modelo.
  task.phase = nextPhase(task.phase, event.data);
  const outcome = commandOutcome(event.data);
  if (outcome) task.consecutiveFailures = outcome.ok ? 0 : (task.consecutiveFailures ?? 0) + 1;
  const run = outcome ? testRun(outcome.command, outcome.ok) : null;
  if (run) task.checks = recordCheck(task.checks, run.command, run.ok);
  if (event.data.kind === 'herramienta') {
    const path = event.data.target;
    if (
      event.data.tool === 'Editar' &&
      path &&
      !task.files.includes(path) &&
      task.files.length < 100
    ) {
      task.files.push(path);
    }
  }
}

/** Los tokens de este turno sumados a los de antes del permiso. */
function withBefore(task: Task, usage: Usage): Usage {
  return task.usageBefore ? addUsage(task.usageBefore, usage) : usage;
}

/**
 * El CLI ha terminado su turno. Si se paró a pedir un permiso que se puede
 * conceder, se queda esperando tu respuesta con su carpeta y su sesión; si no,
 * se entrega para revisar o, si falló, vuelve a ideas.
 */
function realFinished(draft: ClassroomState, taskId: string, input: unknown, now: number): void {
  const result = RunResultSchema.safeParse(input);
  const task = draft.tasks.find((t) => t.id === taskId);
  if (!result.success || !task || task.status !== 'en_marcha') return;
  const name = doerName(draft, task);
  const data = result.data;

  task.lastActivityAt = now;
  if (data.usage) {
    const id = task.attempts + ':' + task.resumes;
    task.measurements ??= [];
    if (!task.measurements.some((x) => x.id === id))
      task.measurements.push({ id, at: now, agent: task.agentId ?? '', usage: data.usage });
  }
  task.usage = data.usage ? withBefore(task, data.usage) : task.usage;
  task.summary = data.summary;
  task.sessionId = data.sessionId ?? task.sessionId;
  task.changes = data.files;
  task.permission = null;
  task.changesRequested = null;
  task.interruption = null;
  // Lo que comentaste y a qué punto volviste eran para la entrega anterior.
  task.reviewComments = [];
  task.restoredTo = null;

  const request = data.permission;
  if (data.ok && request) {
    const never = neverAllowed(request.command);
    if (never === null && task.sessionId) {
      const why = autoDecision(draft.permissions, request);
      if (why) {
        // Tu nivel o una regla tuya lo aprueba: sigue sin esperarte.
        task.permission = { ...request, state: 'aprobado', live: false, instruction: null };
        task.usageBefore = task.usage;
        task.resumes += 1;
        addLog(
          draft,
          now,
          'asignacion',
          `Se aprueba solo «${request.what || request.command}» en ${task.id} (${why}). Sigue.`,
        );
        return;
      }
      task.permission = { ...request, state: 'pendiente', live: false, instruction: null };
      addLog(draft, now, 'espera', `${name} pide permiso en ${task.id} para «${request.command}».`);
      return;
    }
    addLog(
      draft,
      now,
      'info',
      never
        ? `${name} pidió «${request.command}» en ${task.id}, que nunca se permite: ${never}.`
        : `${name} pidió «${request.command}» en ${task.id}, pero su sesión no se puede seguir.`,
    );
  }
  finishReal(draft, task, data.ok ? null : (data.error ?? 'Falló sin explicar por qué.'), now);
  // Cada entrega con cambios es un punto de control, si la carpeta cambió desde el último.
  const status: string = task.status; // finishReal la ha cambiado
  if (data.snapshot && status === 'en_revision' && task.changes.length > 0) {
    task.checkpoints = withCheckpoint(task.checkpoints, {
      ...data.snapshot,
      at: now,
      kind: 'entrega',
      ...totals(data.files),
    });
  }
}

/** Quita de la pizarra tareas terminadas. Solo terminadas: lo demás aún te importa. */
function archiveTasks(draft: ClassroomState, taskIds: string[], now: number): void {
  const done = draft.tasks.filter(
    (t) => taskIds.includes(t.id) && t.status === 'terminada' && !t.archived,
  );
  for (const task of done) task.archived = true;
  if (done.length > 0) {
    addLog(draft, now, 'info', `Borras de la pizarra ${done.map((t) => t.id).join(', ')}.`);
  }
}

/** Tu respuesta a un permiso: si lo apruebas, sigue su sesión; si no, entrega lo que tenga. */
function answerPermission(
  draft: ClassroomState,
  taskId: string,
  allow: boolean,
  now: number,
  instruction = '',
) {
  const task = draft.tasks.find((t) => t.id === taskId);
  if (!task || task.status !== 'en_marcha' || task.permission?.state !== 'pendiente') return;
  const command = task.permission.command;
  const what = task.permission.what || command;
  const other = instruction.trim().slice(0, 500);
  if (other) {
    // Ni sí ni no: otra instrucción. En vivo le llega por el guardia; si se paró,
    // sigue su sesión con ella (sin ejecutar lo que pidió).
    if (task.permission.live) task.permission = null;
    else {
      task.permission.state = 'aprobado';
      task.permission.instruction = other;
      task.usageBefore = task.usage;
      task.resumes += 1;
    }
    addLog(draft, now, 'asignacion', `En vez de «${what}», le dices en ${task.id}: ${other}`);
    return;
  }
  if (allow) draft.permissions = noteApproval(draft.permissions, task.permission);
  if (task.permission.live) {
    // En vivo el alumno sigue trabajando: la respuesta le llega por el guardia.
    task.permission = null;
    if (!allow) task.denied = what;
    addLog(
      draft,
      now,
      allow ? 'asignacion' : 'info',
      allow
        ? `Apruebas «${command}» en ${task.id}. Sigue.`
        : `Deniegas «${what}» en ${task.id}. Sigue sin ello.`,
    );
    return;
  }
  if (allow) {
    task.permission.state = 'aprobado';
    task.usageBefore = task.usage;
    task.resumes += 1;
    if (task.permission.tool === GATE_TOOL) {
      task.gate = 'abierta';
      addLog(draft, now, 'asignacion', `Apruebas el plan de ${task.id}. Ahora lo hace.`);
      return;
    }
    addLog(draft, now, 'asignacion', `Apruebas «${command}» en ${task.id}. Sigue donde lo dejó.`);
    return;
  }
  // Se paró a esperarlo: sin ese permiso no ha terminado. No va a revisar (nada que
  // aprobar), sino a ideas con el motivo; su carpeta se queda para reintentar o descartar.
  if (task.permission.tool === GATE_TOOL) {
    // Paras en la puerta del plan: no ha tocado nada, vuelve a ideas con su plan.
    task.permission = null;
    finishReal(draft, task, 'La paraste en la puerta del plan, sin cambiar nada.', now);
    return;
  }
  task.permission = null;
  task.denied = what;
  finishReal(draft, task, `Le denegaste: ${what}. Sin ese permiso no ha terminado.`, now);
}

/**
 * Reintentar con una condición nueva (p. ej. tras denegarle un permiso): se
 * añade a sus límites y vuelve a la pizarra.
 */
function retryWith(draft: ClassroomState, taskId: string, condition: string, now: number): void {
  const task = draft.tasks.find((t) => t.id === taskId);
  const extra = condition.trim();
  if (!task || task.discarded || task.status !== 'idea' || !extra) return;
  task.limits = [task.limits.trim(), extra].filter(Boolean).join('\n').slice(-1000);
  task.failure = null;
  task.status = 'lista';
  addLog(draft, now, 'info', `Reintentas ${task.id} con una condición nueva: ${extra}`);
}

function discardTask(draft: ClassroomState, taskId: string, now: number): void {
  const task = draft.tasks.find((t) => t.id === taskId);
  if (!task || task.discarded) return;
  if (task.status !== 'idea' && task.status !== 'en_revision') return;
  task.trashFrom = task.status;
  task.archived = task.discarded = true;
  task.status = 'idea';
  addLog(draft, now, 'info', `Papelera · ${task.id}`);
}

/**
 * «Pedir cambios» al revisar: la tarea vuelve al mismo alumno, que sigue en su
 * carpeta y en su misma sesión con lo que le pides. Si está ocupado, espera.
 */
function requestChanges(draft: ClassroomState, taskId: string, feedback: string, now: number) {
  const task = draft.tasks.find((t) => t.id === taskId);
  if (!task || task.status !== 'en_revision' || !task.agentId) return;
  const said = feedback.trim().slice(0, 2000);
  if (!said && task.reviewComments.length === 0) return;
  task.status = 'lista';
  // Vuelve a quien la hizo: su alumno, o el profesor (que no ocupa pupitre).
  if (!task.teacher) task.assignedAgentId = task.agentId;
  task.changesRequested = feedbackFor(said, task.reviewComments, restoredNumber(task));
  task.progress = 0;
  const name = doerName(draft, task);
  const comments = task.reviewComments.length;
  // Ya van en lo que le llega: no se le vuelven a mandar.
  task.reviewComments = [];
  const extra =
    comments > 0 ? ` (y ${comments} comentario${comments === 1 ? '' : 's'} en el diff)` : '';
  addLog(draft, now, 'asignacion', `Pides cambios en ${task.id} a ${name}: ${said || '—'}${extra}`);
}

/**
 * Si volviste a un punto de control distinto de su última entrega, su número
 * (desde 1), para decírselo al alumno: su carpeta ya no es la que dejó.
 */
function restoredNumber(task: Task): number | null {
  if (task.restoredTo === null) return null;
  const lastDelivery = task.checkpoints.findLast((c) => c.kind === 'entrega');
  if (lastDelivery?.sha === task.restoredTo) return null;
  const index = task.checkpoints.findIndex((c) => c.sha === task.restoredTo);
  return index === -1 ? null : index + 1;
}

function addReviewComment(draft: ClassroomState, taskId: string, input: unknown): void {
  const task = draft.tasks.find((t) => t.id === taskId);
  const comment = ReviewCommentSchema.safeParse(input);
  if (!task || task.status !== 'en_revision' || !comment.success) return;
  if (task.reviewComments.length >= MAX_COMMENTS) return;
  if (task.reviewComments.some((c) => c.id === comment.data.id)) return;
  task.reviewComments.push(comment.data);
}

/** La carpeta de la tarea ya está como en ese punto de control: sus cambios son los de entonces. */
function checkpointRestored(
  draft: ClassroomState,
  action: { taskId: string; sha: string; changes: unknown; saved: unknown },
  now: number,
): void {
  const task = draft.tasks.find((t) => t.id === action.taskId);
  const changes = z.array(FileChangeSchema).max(500).safeParse(action.changes);
  const target = task?.checkpoints.findIndex((c) => c.sha === action.sha) ?? -1;
  if (!task || task.status !== 'en_revision' || !changes.success || target === -1) return;
  const saved = SnapshotSchema.nullable().safeParse(action.saved);
  if (saved.success && saved.data) {
    task.checkpoints = withCheckpoint(task.checkpoints, {
      ...saved.data,
      at: now,
      kind: 'antes_de_volver',
      ...totals(task.changes),
    });
  }
  task.changes = changes.data;
  task.files = changes.data.map((c) => c.path);
  task.restoredTo = action.sha;
  addLog(draft, now, 'info', `Devuelves ${task.id} al punto de control ${target + 1}.`);
}

// ---------------------------------------------------------------------------
// Automatizaciones
// ---------------------------------------------------------------------------

function createAutomation(draft: ClassroomState, input: unknown, cron: string, now: number) {
  const template = AutomationTemplateSchema.safeParse(input);
  const problem = cronProblem(cron, now);
  if (!template.success || problem) {
    addLog(draft, now, 'info', `Automatización rechazada: ${problem ?? 'la ficha no es válida'}.`);
    return;
  }
  if (draft.automations.length >= MAX_AUTOMATIONS) {
    addLog(draft, now, 'info', `Automatización rechazada: ya hay ${MAX_AUTOMATIONS}.`);
    return;
  }
  // La ficha tiene que valer como tarea de este aula (IA, alumno, zona…).
  const check = validateNewTask(draft, taskInput(template.data));
  if (!check.ok) {
    addLog(draft, now, 'info', `Automatización rechazada: ${check.errors.join('; ')}`);
    return;
  }
  const id = `A${draft.nextAutomationNumber}`;
  draft.nextAutomationNumber += 1;
  const automation: Automation = {
    id,
    cron: cron.trim(),
    template: template.data,
    enabled: true,
    createdAt: now,
    nextRunAt: nextRunAt(cron, now),
    lastRunAt: null,
    lastTaskId: null,
    runs: 0,
    skipped: 0,
  };
  draft.automations.push(automation);
  addLog(
    draft,
    now,
    'info',
    `El profesor crea la automatización ${id} «${automation.template.title}»: ${cronLabel(automation.cron)}.`,
  );
}

function taskInput(template: AutomationTemplate) {
  return {
    ...template,
    files: template.files.length > 0 ? template.files : undefined,
    dependsOn: [],
    start: 'ahora' as const,
    scheduledAt: null,
  };
}

/**
 * Las automatizaciones a las que ya les toca. Si la app estuvo cerrada y se
 * saltó varias veces, solo se crea una tarea: la siguiente se cuenta desde ahora.
 */
function runDueAutomations(draft: ClassroomState, now: number): void {
  for (const automation of draft.automations) {
    if (!automation.enabled || automation.nextRunAt === null || automation.nextRunAt > now) {
      continue;
    }
    automation.nextRunAt = nextRunAt(automation.cron, now);
    fireAutomation(draft, automation, now, true);
  }
}

/** Crea su tarea, salvo que la de la vez anterior siga abierta. */
function fireAutomation(
  draft: ClassroomState,
  automation: Automation,
  now: number,
  scheduled: boolean,
): void {
  const previous = draft.tasks.find((t) => t.id === automation.lastTaskId);
  if (previous && !previous.archived && previous.status !== 'terminada') {
    if (scheduled) automation.skipped += 1;
    addLog(draft, now, 'info', `${automation.id} se salta esta vez: ${previous.id} sigue abierta.`);
    return;
  }
  const before = draft.nextTaskNumber;
  createTask(draft, taskInput(automation.template), now);
  if (draft.nextTaskNumber === before) return; // rechazada: ya está en el registro
  const task = draft.tasks.at(-1);
  if (!task) return;
  task.automationId = automation.id;
  automation.lastTaskId = task.id;
  automation.lastRunAt = now;
  automation.runs += 1;
  addLog(draft, now, 'asignacion', `La automatización ${automation.id} apunta ${task.id}.`);
}

function totals(files: readonly { added: number; removed: number }[]) {
  return {
    added: files.reduce((sum, f) => sum + f.added, 0),
    removed: files.reduce((sum, f) => sum + f.removed, 0),
    files: files.length,
  };
}

/** Cierra el trabajo de un alumno real: a revisar si dejó cambios o informe; si no, a ideas. */
function finishReal(
  draft: ClassroomState,
  task: Task,
  error: string | null,
  now: number,
  emptyReason = 'Terminó sin cambiar ningún archivo ni dejar informe.',
): void {
  const agent = draft.agents.find((a) => a.id === task.agentId);
  if (agent && agent.currentTaskId === task.id) agent.currentTaskId = null;
  const name = doerName(draft, task);
  task.phase = null;

  if (error === null && task.changes.length > 0) {
    task.status = 'en_revision';
    task.progress = 100;
    task.files = task.changes.map((f) => f.path);
    addLog(
      draft,
      now,
      'revision',
      `${name} entrega ${task.id} con cambios reales. Espera tu revisión.`,
    );
    return;
  }

  // Sin tocar archivos pero con su informe (una revisión, un análisis, feedback):
  // también es una entrega. Se revisa el informe, no hay rama que confirmar.
  if (error === null && task.summary?.trim()) {
    task.status = 'en_revision';
    task.progress = 100;
    task.files = [];
    task.failure = null;
    addLog(
      draft,
      now,
      'revision',
      `${name} entrega ${task.id} con un informe. Espera tu revisión.`,
    );
    return;
  }

  task.status = 'idea';
  task.progress = 0;
  task.failure = error ?? emptyReason;
  addLog(
    draft,
    now,
    'info',
    `${name} no pudo terminar ${task.id}: ${task.failure} Vuelve a ideas; actívala para reintentar.`,
  );
}

/**
 * Un alumno real pide permiso en vivo (instalar, descargar) mientras trabaja.
 * Se apunta en su tarea, nunca en el chat del profesor, y espera tu respuesta.
 * Lo que está en la lista negra ni se pregunta.
 */
function realAsk(draft: ClassroomState, taskId: string, input: unknown, now: number): void {
  const request = PermissionRequestSchema.safeParse(input);
  const task = draft.tasks.find((t) => t.id === taskId);
  if (!request.success || !task || task.status !== 'en_marcha') return;
  if (neverAllowed(request.data.command) !== null) return;
  // Ya lo tenías delante (la ventana se recargó): no se apunta dos veces.
  const current = task.permission;
  if (current?.state === 'pendiente' && current.live && current.command === request.data.command)
    return;
  task.permission = { ...request.data, state: 'pendiente', live: true, instruction: null };
  const name = doerName(draft, task);
  addLog(
    draft,
    now,
    'espera',
    `${name} pide permiso en ${task.id} para «${request.data.command}».`,
  );
}

/** Un permiso en vivo aprobado sin preguntarte (por tu nivel o una regla). Solo se apunta. */
function realAutoApproved(
  draft: ClassroomState,
  taskId: string,
  input: unknown,
  why: string,
  now: number,
): void {
  const request = PermissionRequestSchema.safeParse(input);
  const task = draft.tasks.find((t) => t.id === taskId);
  if (!request.success || !task) return;
  addLog(
    draft,
    now,
    'asignacion',
    `Se aprueba solo «${request.data.what || request.data.command}» en ${task.id} (${why.slice(0, 300)}).`,
  );
}

/** Lo que dejaban las versiones anteriores al terminar sin cambios aunque hubiera informe. */
const OLD_NO_CHANGES = 'Terminó sin cambiar ningún archivo.';

/**
 * Al abrir la app no hay ningún CLI trabajando. Las tareas reales que estaban
 * en marcha se quedaron a medias: si su CLI llegó a contar su sesión, esperan
 * con su alumno y su carpeta a que pulses «Reanudar» (o las dejes en ideas);
 * si no, vuelven a ideas. Nunca se relanzan solas.
 */
export function interruptRealTasks(
  state: ClassroomState,
  now: number,
  alive: ReadonlySet<string> = new Set(),
): ClassroomState {
  const draft = structuredClone(state);
  for (const task of draft.tasks) {
    // Solo se recargó la ventana: su CLI sigue trabajando, no se ha cortado nada.
    if (task.status === 'en_marcha' && alive.has(task.id)) continue;
    // Esperando tu permiso no hay ningún CLI trabajando: sigue esperando.
    // (En vivo sí: el CLI que esperaba la respuesta ya no existe.)
    if (
      task.status === 'en_marcha' &&
      task.permission?.state === 'pendiente' &&
      !task.permission.live
    )
      continue;
    // Un informe que se dio por fallo antes de que existieran las entregas sin cambios.
    if (task.status === 'idea' && task.failure === OLD_NO_CHANGES && task.summary) {
      task.status = 'en_revision';
      task.progress = 100;
      task.failure = null;
      addLog(draft, now, 'revision', `${task.id} entregó un informe. Espera tu revisión.`);
      continue;
    }
    if (task.status !== 'en_marcha') continue;
    if (task.interruption === 'esperando') continue;
    task.permission = null;
    if (task.sessionId) {
      task.interruption = 'esperando';
      addLog(
        draft,
        now,
        'espera',
        `${task.id} se quedó a medias al cerrar la app. Su carpeta y su sesión siguen: pulsa «Reanudar» para que siga donde lo dejó.`,
      );
      continue;
    }
    const agent = draft.agents.find((a) => a.id === task.agentId);
    if (agent && agent.currentTaskId === task.id) agent.currentTaskId = null;
    task.status = 'idea';
    task.progress = 0;
    task.interruption = null;
    task.failure = 'La app se cerró mientras trabajaba, antes de que su CLI empezara la sesión.';
    addLog(draft, now, 'info', `${task.id} se quedó a medias al cerrar la app. Vuelve a ideas.`);
  }
  return draft;
}

/** «Reanudar» una tarea que se cortó al cerrar la app: su CLI sigue su misma sesión. */
function resumeInterrupted(draft: ClassroomState, taskId: string, now: number): void {
  const task = draft.tasks.find((t) => t.id === taskId);
  if (!task || task.status !== 'en_marcha' || task.interruption !== 'esperando') return;
  if (!task.sessionId) return;
  task.interruption = 'reanudando';
  // Los tokens de esta vuelta se suman a los que ya llevaba.
  task.usageBefore = task.usage;
  const name = doerName(draft, task);
  addLog(draft, now, 'asignacion', `${name} reanuda ${task.id} donde lo dejó.`);
}

/** No reanudarla: vuelve a ideas con su carpeta, para reintentarla o descartarla. */
function abandonInterrupted(draft: ClassroomState, taskId: string, now: number): void {
  const task = draft.tasks.find((t) => t.id === taskId);
  if (!task || task.status !== 'en_marcha' || task.interruption !== 'esperando') return;
  task.interruption = null;
  finishReal(draft, task, 'La app se cerró mientras trabajaba y no la reanudaste.', now);
}

function addLog(draft: ClassroomState, at: number, kind: LogKind, text: string): void {
  draft.log.push({ id: draft.nextLogId, at, kind, text });
  draft.nextLogId += 1;
  if (draft.log.length > MAX_LOG_ENTRIES) {
    draft.log.splice(0, draft.log.length - MAX_LOG_ENTRIES);
  }
}

function agentName(state: ClassroomState, id: string): string {
  return state.agents.find((a) => a.id === id)?.name ?? id;
}

function providerName(state: ClassroomState, id: string): string {
  return state.providers.find((p) => p.id === id)?.name ?? id;
}

/**
 * Dónde se ve una tarea en la pizarra y en los contadores. Un alumno real que
 * se para a esperar tu permiso sigue «en marcha» para el motor (no se le quita
 * la tarea), pero se ve como bloqueada: está esperando algo de ti.
 */
export function boardStatus(task: Task): Task['status'] {
  return task.status === 'en_marcha' &&
    (task.permission?.state === 'pendiente' || task.interruption === 'esperando')
    ? 'bloqueada'
    : task.status;
}

export type AgentStatus = 'trabajando' | 'para_revisar' | 'esperando' | 'libre';

export const AGENT_STATUS_LABELS: Record<AgentStatus, string> = t.labels.agentStatus;

/**
 * Estado de un alumno para la barra lateral, de más a menos urgente para ti:
 * trabajando, con una entrega para revisar, esperando una tarea suya
 * bloqueada, o libre.
 */
export function agentStatus(state: ClassroomState, agent: Agent): AgentStatus {
  const current = state.tasks.find((t) => t.id === agent.currentTaskId);
  if (current?.permission?.state === 'pendiente' || current?.interruption === 'esperando')
    return 'esperando';
  if (agent.currentTaskId !== null) return 'trabajando';
  if (state.tasks.some((t) => t.agentId === agent.id && t.status === 'en_revision')) {
    return 'para_revisar';
  }
  if (state.tasks.some((t) => t.assignedAgentId === agent.id && t.status === 'bloqueada')) {
    return 'esperando';
  }
  return 'libre';
}

/** La tarea que el profesor está haciendo él mismo, si hace alguna. */
export function teacherTask(state: ClassroomState): Task | undefined {
  return state.tasks.find((t) => t.teacher !== null && t.status === 'en_marcha');
}

/**
 * Estado del profesor cuando hace una tarea suya, como el de un alumno:
 * trabajando, o esperando un permiso o a que la reanudes. null: no está con
 * ninguna y su recuadro dice lo de siempre.
 */
export function teacherStatus(state: ClassroomState): 'trabajando' | 'esperando' | null {
  const task = teacherTask(state);
  if (!task) return null;
  if (task.permission?.state === 'pendiente' || task.interruption === 'esperando')
    return 'esperando';
  return 'trabajando';
}

function taskNumber(task: Task): number {
  return Number(task.id.slice(1));
}

export function slugify(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
