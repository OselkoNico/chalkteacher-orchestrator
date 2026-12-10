import { RunResultSchema, LiveEventSchema, addUsage, isRealProvider } from './live';
import { nextStudentAnimal, studentCatalog } from './avatars';
import { commandOutcome, nextPhase, recordCheck, testCommand } from './delivery';
import { neverAllowed, PermissionRequestSchema } from './permissions';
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
  NewProviderInputSchema,
  NewTaskInputSchema,
  type Agent,
  type ClassroomState,
  type LogKind,
  type Task,
  type Usage,
} from './types';

/**
 * El motor del aula: funciones puras que reciben el estado y una acción y
 * devuelven el estado nuevo. Aquí no hay modelos de IA: el reparto lo decide
 * este código, así que esperar no gasta ni una llamada ni un token.
 */

export type Action =
  | { type: 'tick'; now: number }
  | { type: 'createTask'; now: number; input: unknown }
  | { type: 'activateIdea'; now: number; taskId: string }
  | { type: 'approve'; now: number; taskId: string }
  | { type: 'addProvider'; now: number; input: unknown }
  | { type: 'setAgentReal'; now: number; agentId: string; real: boolean }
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
  /** Un permiso en vivo que tu nivel o una regla tuya ha aprobado sin preguntarte. */
  | { type: 'realAutoApproved'; now: number; taskId: string; request: unknown; why: string }
  | { type: 'setPermissionLevel'; now: number; level: unknown }
  | { type: 'acceptRule'; now: number; key: string }
  | { type: 'dismissRule'; now: number; key: string }
  | { type: 'removeRule'; now: number; key: string }
  | { type: 'discard'; now: number; taskId: string }
  | { type: 'requestChanges'; now: number; taskId: string; feedback: string }
  | { type: 'archive'; now: number; taskIds: string[] }
  | { type: 'setStudentOrder'; now: number; providerId: string; order: string[] }
  /** Tras cerrarse la app a mitad: seguir su sesión, o dejar la tarea en ideas. */
  | { type: 'resumeInterrupted'; now: number; taskId: string }
  | { type: 'abandonInterrupted'; now: number; taskId: string };

/** Máximo de entradas que guarda el registro, para que la memoria no crezca sin fin. */
export const MAX_LOG_ENTRIES = 200;

export function reducer(state: ClassroomState, action: Action): ClassroomState {
  // Trabajamos sobre una copia: el estado de entrada nunca se modifica.
  const draft = structuredClone(state);

  switch (action.type) {
    case 'setStudentOrder':
      setStudentOrder(draft, action.providerId, action.order);
      break;
    case 'tick':
      releaseScheduledTasks(draft, action.now);
      advanceRunningTasks(draft, action.now);
      break;
    case 'createTask':
      createTask(draft, action.input, action.now);
      break;
    case 'activateIdea':
      activateIdea(draft, action.taskId, action.now);
      break;
    case 'approve':
      approveTask(draft, action.taskId, action.now);
      break;
    case 'addProvider':
      addProvider(draft, action.input, action.now);
      break;
    case 'setAgentReal':
      setAgentReal(draft, action.agentId, action.real, action.now);
      break;
    case 'realActivity':
      realActivity(draft, action.taskId, action.event);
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
    case 'discard':
      discardTask(draft, action.taskId, action.now);
      break;
    case 'requestChanges':
      requestChanges(draft, action.taskId, action.feedback, action.now);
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
  dispatch(draft, action.now);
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

  if (!state.providers.some((p) => p.id === data.providerId)) {
    errors.push('Esa IA no existe en el aula');
  }
  if (data.assignedAgentId !== null) {
    const agent = state.agents.find((a) => a.id === data.assignedAgentId);
    if (!agent) errors.push('Ese alumno no existe');
    else if (agent.providerId !== data.providerId) errors.push('Ese alumno no es de esa IA');
  }
  for (const depId of data.dependsOn) {
    if (!state.tasks.some((t) => t.id === depId)) errors.push(`La tarea ${depId} no existe`);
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
    providerId: data.providerId,
    assignedAgentId: data.assignedAgentId,
    agentId: null,
    status,
    dependsOn: [...new Set(data.dependsOn)],
    zone: data.zone,
    files: data.files ?? [`src/${slugify(data.zone) || 'general'}/index.ts`],
    scheduledAt: data.start === 'programada' ? data.scheduledAt : null,
    progress: 0,
    branch: null,
    waitingReason: null,
    createdAt: now,
    real: false,
    usage: null,
    changes: [],
    summary: null,
    model: null,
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
    interruption: null,
    checks: [],
    phase: null,
  };
  draft.tasks.push(task);

  const who = task.assignedAgentId
    ? `para ${agentName(draft, task.assignedAgentId)}`
    : `en la sección de ${providerName(draft, task.providerId)}`;
  addLog(draft, now, 'info', `El profesor escribe ${id} «${task.title}» ${who} (${status}).`);
}

// ---------------------------------------------------------------------------
// Acciones del profesor
// ---------------------------------------------------------------------------

function activateIdea(draft: ClassroomState, taskId: string, now: number): void {
  const task = draft.tasks.find((t) => t.id === taskId);
  if (!task || task.status !== 'idea') return;
  task.status = 'lista';
  task.failure = null;
  addLog(draft, now, 'info', `El profesor activa la idea ${task.id}.`);
}

function approveTask(draft: ClassroomState, taskId: string, now: number): void {
  const task = draft.tasks.find((t) => t.id === taskId);
  if (!task || task.status !== 'en_revision') return;
  task.status = 'terminada';
  addLog(draft, now, 'fin', `El profesor aprueba ${task.id}. Terminada.`);
}

const PROVIDER_COLORS = ['#c9a0dc', '#f4a259', '#8ecae6', '#ffd166', '#ef8a8a', '#a7c957'];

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

function addProvider(draft: ClassroomState, input: unknown, now: number): void {
  const parsed = NewProviderInputSchema.safeParse(input);
  if (!parsed.success) return;
  const name = parsed.data.name;
  const id = slugify(name);
  if (id === '' || draft.providers.some((p) => p.id === id)) return;

  const color = PROVIDER_COLORS[draft.providers.length % PROVIDER_COLORS.length] ?? '#ffffff';
  draft.providers.push({ id, name, color });

  // Cada IA nueva llega con un alumno falso para poder probarla.
  // Su retrato sale del catálogo de esa IA (o de cualquiera, si no tiene uno propio).
  const animal = nextStudentAnimal(draft, id).id;
  draft.agents.push({
    id: `${id}-1`,
    name: `${name} 1`,
    animal,
    color,
    providerId: id,
    model: 'simulado',
    effort: 'media',
    speed: 15,
    currentTaskId: null,
    wakeCount: 0,
    real: false,
  });
  addLog(draft, now, 'info', `Se suma ${name} al aula con un alumno nuevo.`);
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

/** Los alumnos falsos avanzan su tarea. Al llegar a 100 la entregan para revisión. */
function advanceRunningTasks(draft: ClassroomState, now: number): void {
  for (const agent of draft.agents) {
    // Los reales avanzan con lo que cuenta su CLI, no con el reloj.
    if (agent.currentTaskId === null || agent.real) continue;
    const task = draft.tasks.find((t) => t.id === agent.currentTaskId);
    if (!task || task.status !== 'en_marcha') continue;

    task.progress = Math.min(100, task.progress + agent.speed);
    if (task.progress === 100) {
      task.status = 'en_revision';
      agent.currentTaskId = null;
      addLog(draft, now, 'revision', `${agent.name} entrega ${task.id}. Espera tu revisión.`);
    }
  }
}

// ---------------------------------------------------------------------------
// El reparto
// ---------------------------------------------------------------------------

/**
 * Recorre las tareas en orden de creación y decide, para cada una que pueda
 * arrancar, si espera (y por qué) o qué alumno la coge. Un solo sitio decide
 * quién trabaja, así una tarea nunca se adjudica dos veces.
 */
export function dispatch(draft: ClassroomState, now: number): void {
  const pending = draft.tasks
    .filter((t) => t.status === 'lista' || t.status === 'bloqueada')
    .sort((a, b) => a.createdAt - b.createdAt || taskNumber(a) - taskNumber(b));

  for (const task of pending) {
    const reason = waitingReasonFor(draft, task);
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

function findFreeAgent(state: ClassroomState, task: Task): Agent | undefined {
  if (task.assignedAgentId !== null) {
    const agent = state.agents.find((a) => a.id === task.assignedAgentId);
    return agent && agent.currentTaskId === null ? agent : undefined;
  }
  // El primero libre de su IA, siguiendo el orden de los pupitres.
  return state.agents.find((a) => a.providerId === task.providerId && a.currentTaskId === null);
}

function startTask(draft: ClassroomState, task: Task, agent: Agent, now: number): void {
  task.status = 'en_marcha';
  task.agentId = agent.id;
  task.branch = `tarea/${task.id.toLowerCase()}-${slugify(task.title).slice(0, 30)}`;
  task.real = agent.real;
  task.failure = null;
  task.interruption = null;
  task.attempts += 1;
  // Cada vuelta empieza explorando y cuenta solo sus propias pruebas.
  task.phase = null;
  task.checks = [];
  // Con cambios pedidos sigue lo que ya tenía: su carpeta, su sesión y sus tokens.
  if (agent.real && task.changesRequested !== null) {
    task.progress = 0;
    task.permission = null;
    task.usageBefore = task.usage;
  } else if (agent.real) {
    // Los archivos y el progreso los irá contando el propio alumno.
    task.files = [];
    task.progress = 0;
    task.usage = null;
    task.changes = [];
    task.sessionId = null;
    task.permission = null;
    task.usageBefore = null;
    task.denied = null;
  }
  // Un alumno simulado no tiene sesión que seguir: lo pedido queda en el historial.
  if (!agent.real) task.changesRequested = null;
  agent.currentTaskId = task.id;
  agent.wakeCount += 1;
  addLog(draft, now, 'asignacion', `${agent.name} coge ${task.id} en la rama ${task.branch}.`);
}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

// --- Alumnos reales -------------------------------------------------------

/** Solo se cambia de simulado a real (o al revés) con el alumno libre y de una IA que lo admita. */
function setAgentReal(draft: ClassroomState, agentId: string, real: boolean, now: number): void {
  const agent = draft.agents.find((a) => a.id === agentId);
  if (!agent || agent.currentTaskId !== null || agent.real === real) return;
  if (real && !isRealProvider(agent.providerId)) return;
  agent.real = real;
  addLog(
    draft,
    now,
    'info',
    real
      ? `${agent.name} pasa a ser un alumno real: sus tareas las hará el CLI de verdad.`
      : `${agent.name} vuelve a ser simulado.`,
  );
}

/** Lo que va contando el alumno real mientras trabaja. */
function realActivity(draft: ClassroomState, taskId: string, input: unknown): void {
  const event = LiveEventSchema.safeParse(input);
  const task = draft.tasks.find((t) => t.id === taskId);
  if (!event.success || !task || !task.real || task.status !== 'en_marcha') return;

  if (event.data.kind === 'uso') task.usage = withBefore(task, event.data.usage);
  if (event.data.kind === 'modelo') task.model = event.data.model;
  if (event.data.kind === 'sesion') task.sessionId = event.data.sessionId;
  // La fase y las pruebas salen de sus herramientas: sin preguntar al modelo.
  task.phase = nextPhase(task.phase, event.data);
  const outcome = commandOutcome(event.data);
  const tests = outcome ? testCommand(outcome.command) : null;
  if (outcome && tests) task.checks = recordCheck(task.checks, tests, outcome.ok);
  if (event.data.kind === 'herramienta') {
    // Sin saber cuánto falta, cada paso acerca un poco la barra, sin llegar al final.
    task.progress = Math.min(90, task.progress + 3);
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
  if (!result.success || !task || !task.real || task.status !== 'en_marcha') return;
  const agent = draft.agents.find((a) => a.id === task.agentId);
  const name = agent?.name ?? 'El alumno';
  const data = result.data;

  task.usage = data.usage ? withBefore(task, data.usage) : task.usage;
  task.summary = data.summary;
  task.sessionId = data.sessionId ?? task.sessionId;
  task.changes = data.files;
  task.permission = null;
  task.changesRequested = null;
  task.interruption = null;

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
    addLog(draft, now, 'asignacion', `Apruebas «${command}» en ${task.id}. Sigue donde lo dejó.`);
    return;
  }
  // Se paró a esperarlo: sin ese permiso no ha terminado. No va a revisar (nada que
  // aprobar), sino a ideas con el motivo; su carpeta se queda para reintentar o descartar.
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
  if (!task || task.status !== 'idea' || !extra) return;
  task.limits = [task.limits.trim(), extra].filter(Boolean).join('\n').slice(-1000);
  task.failure = null;
  task.status = 'lista';
  addLog(draft, now, 'info', `Reintentas ${task.id} con una condición nueva: ${extra}`);
}

/**
 * Descartas una tarea que no salió (tras un fallo o un permiso denegado) o una
 * entrega que no quieres. Si era real, la app ya ha borrado su carpeta y su
 * rama; aquí deja de salir en la pizarra.
 */
function discardTask(draft: ClassroomState, taskId: string, now: number): void {
  const task = draft.tasks.find((t) => t.id === taskId);
  if (!task || task.discarded) return;
  const failed = task.status === 'idea' && task.real && task.failure !== null;
  if (!failed && task.status !== 'en_revision') return;
  task.discarded = true;
  task.archived = true;
  task.changesRequested = null;
  addLog(
    draft,
    now,
    'info',
    task.real
      ? `Descartas ${task.id}. Su carpeta y su rama se han borrado.`
      : `Descartas ${task.id}.`,
  );
}

/**
 * «Pedir cambios» al revisar: la tarea vuelve al mismo alumno, que sigue en su
 * carpeta y en su misma sesión con lo que le pides. Si está ocupado, espera.
 */
function requestChanges(draft: ClassroomState, taskId: string, feedback: string, now: number) {
  const task = draft.tasks.find((t) => t.id === taskId);
  const text = feedback.trim().slice(0, 2000);
  if (!task || task.status !== 'en_revision' || !text || !task.agentId) return;
  task.status = 'lista';
  task.assignedAgentId = task.agentId;
  task.changesRequested = text;
  task.progress = 0;
  const name = agentName(draft, task.agentId);
  addLog(draft, now, 'asignacion', `Pides cambios en ${task.id} a ${name}: ${text}`);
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
  const name = agent?.name ?? 'El alumno';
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
  if (!request.success || !task || !task.real || task.status !== 'en_marcha') return;
  if (neverAllowed(request.data.command) !== null) return;
  task.permission = { ...request.data, state: 'pendiente', live: true, instruction: null };
  const name = draft.agents.find((a) => a.id === task.agentId)?.name ?? 'El alumno';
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
  if (!request.success || !task || !task.real) return;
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
export function interruptRealTasks(state: ClassroomState, now: number): ClassroomState {
  const draft = structuredClone(state);
  for (const task of draft.tasks) {
    // Esperando tu permiso no hay ningún CLI trabajando: sigue esperando.
    // (En vivo sí: el CLI que esperaba la respuesta ya no existe.)
    if (
      task.real &&
      task.status === 'en_marcha' &&
      task.permission?.state === 'pendiente' &&
      !task.permission.live
    )
      continue;
    // Un informe que se dio por fallo antes de que existieran las entregas sin cambios.
    if (task.real && task.status === 'idea' && task.failure === OLD_NO_CHANGES && task.summary) {
      task.status = 'en_revision';
      task.progress = 100;
      task.failure = null;
      addLog(draft, now, 'revision', `${task.id} entregó un informe. Espera tu revisión.`);
      continue;
    }
    if (!task.real || task.status !== 'en_marcha') continue;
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
  const name = task.agentId ? agentName(draft, task.agentId) : 'El alumno';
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
 * Archivos que el alumno ya ha tocado. Los agentes falsos los van tocando en
 * orden según avanza su progreso; los reales informarán de verdad.
 */
export function touchedFiles(task: Task): string[] {
  if (task.real) return task.files;
  if (task.status === 'en_revision' || task.status === 'terminada') return task.files;
  if (task.status !== 'en_marcha') return [];
  const count = Math.ceil((task.progress / 100) * task.files.length);
  return task.files.slice(0, Math.max(1, count));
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

export const AGENT_STATUS_LABELS: Record<AgentStatus, string> = {
  trabajando: 'Trabajando',
  para_revisar: 'Para revisar',
  esperando: 'Esperando',
  libre: 'Libre',
};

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
