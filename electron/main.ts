import {
  app,
  BrowserWindow,
  Notification,
  dialog,
  ipcMain,
  nativeImage,
  net,
  powerSaveBlocker,
  protocol,
  session,
  shell,
  systemPreferences,
  type IpcMainInvokeEvent,
} from 'electron';
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { AlertRequestSchema, createAlerts } from '../src/core/alerts';
import { activeNotices } from '../src/core/notices';
import { opinion } from './agents/opinion';
import { periodRows, completionPeriod } from '../src/core/coordination';
import { integrate, Operation } from './integration';
import { PrefKeySchema, PrefValueSchema } from '../src/core/prefs';
import { installerStep, runInstallerStep, WINDOWS_APP_ID } from './squirrel';
import { createDockIndicator } from './dock';
import { pathToFileURL } from 'node:url';
import {
  ConfirmMessageSchema,
  RealProviderSchema,
  StartAgentRequestSchema,
  TaskIdSchema,
  BranchSchema,
  type LiveEvent,
  type RunResult,
} from '../src/core/live';
import {
  EMPTY_MEMORY,
  remember,
  TeacherAskSchema,
  TeacherConfigSchema,
  TeacherMemorySchema,
  type TeacherMemory,
  type TeacherResult,
} from '../src/core/teacherBrain';
import { ClassroomStateSchema, type ClassroomState } from '../src/core/types';
import { ShaSchema } from '../src/core/review';
import { PortNumberSchema, type AwakeState } from '../src/core/system';
import { openPorts } from './ports';
import { findSkills } from './skills';
import { cloneRepo, githubAccount } from './github';
import { startDictation } from './dictation';
import { createWhisper, type Whisper } from './whisper';
import { DictationSettingsSchema, WhisperModelIdSchema } from '../src/core/dictation';
import { parseGithubSource } from '../src/core/github';
import { PrincipalNameSchema } from '../src/core/greeting';
import { cliVersions, updateCli } from './agents/updates';
import { ChatSessionSchema } from '../src/core/history';
import { MAX_TEACHERS, teacherCount, type ClassroomInfo } from '../src/core/classrooms';
import { LevelTableSchema, parseLevels } from '../src/core/levels';
import type { SetAside } from '../src/core/salvage';
import { adoptLoginShellPath, cliStatus, configuredModel, teacherModels } from './agents/cli';
import { deliveryFiles, compareDelivery, insideRepo, listFiles, repoRoot } from './agents/git';
import { FileSourceSchema, FileWriteRequestSchema } from '../src/core/files';
import { ignoreProgramsInFolder } from './command';
import { detectEditors, editorPlan, isMedia, isRunnable, openInEditor } from './editor';
import { changedFiles, readBranchFile, readProjectFile, writeProjectFile } from './files';
import { createAgentManager, type AgentManager } from './agents/manager';
import { killAllTrees } from './agents/runner';
import { sandboxState } from './agents/sandbox';
import { folderReachable, setupWindowsSandbox } from './agents/codexSandbox';
import { quitWarning } from './quit';
import { animalText, LanguageSchema, loadLanguage, setLanguage, texts } from './language';
import { createFeed, type Feed } from './agents/feed';
import { createGuard, type Guard } from './agents/guard';
import { createTeacher } from './agents/teacher';
import { repoPrograms } from './agents/repoPrograms';
import { IPC } from './ipc';
import { createTerminals, type Terminals } from './terminal';
import { createBrowser, isBrowserContents, type BuiltInBrowser } from './browser';
import { BrowserActionSchema, BrowserBoundsSchema } from '../src/core/browser';
import { createLimits, type Limits } from './limits';
import { openStore, type ClassroomStore } from './store';
import { pendingFiles } from '../src/core/delivery';
import { dataFolder } from './dataDir';
import { legalFile, LegalDocSchema } from './legal';

/**
 * Proceso principal de Chalkteacher. Medidas de seguridad, siguiendo la guía
 * de Electron: la ventana va con sandbox y aislamiento de contexto, sin Node;
 * la interfaz se sirve por un protocolo propio (app://aula) y no por file://;
 * no se abren ventanas nuevas ni se navega fuera; no se conceden permisos;
 * y el IPC solo acepta sus canales, con todo lo que llega validado con Zod.
 * Los alumnos reales son los CLI oficiales de cada IA, lanzados sin shell en
 * su propio worktree; la app nunca lee ni guarda credenciales.
 */

// Los define el plugin de Vite de Electron Forge.
declare const MAIN_WINDOW_VITE_DEV_SERVER_URL: string | undefined;
declare const MAIN_WINDOW_VITE_NAME: string;

const APP_SCHEME = 'app';
const APP_HOST = 'aula';
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let store: ClassroomStore | null = null;
let agents: AgentManager | null = null;
let guard: Guard | null = null;
let teacher: ReturnType<typeof createTeacher> | null = null;
let limits: Limits | null = null;
/** El PATH de tu terminal: hasta tenerlo, parecería que faltan los CLI. */
let pathReady: Promise<void> = Promise.resolve();
/** Lo que espera como mucho el fin de una tarea a que se lean los límites. */
const LIMITS_WAIT_MS = 2000;
let feed: Feed | null = null;
let terminals: Terminals | null = null;
let browser: BuiltInBrowser | null = null;

/** Turnos del profesor en marcha: no se le cambia el CLI a mitad de turno. */
let teacherTurns = 0;

/** Los iconos: en branding/ al desarrollar; dentro de la app, ya instalada. */
function iconPath(file: string): string {
  const dir = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), 'branding');
  return path.join(dir, file);
}

let updateDock = () => {};

function setupDock(manager: AgentManager, studentGuard: Guard) {
  const dock = app.dock;
  if (!dock) return;
  const awake = nativeImage.createFromPath(iconPath('icono.png'));
  const asleep = nativeImage.createFromPath(iconPath('icono-dormido.png'));
  if (awake.isEmpty() || asleep.isEmpty()) return;
  const indicate = createDockIndicator((active) => dock.setIcon(active ? awake : asleep));
  updateDock = () => indicate(teacherTurns, manager.runningTasks(), studentGuard.asking);
  updateDock();
}

/** El bloqueo de reposo del botón de la taza, si está encendido (powerSaveBlocker). */
let awakeBlocker: number | null = null;

/**
 * El botón de la taza de café: encendido, el Mac no se duerme y la pantalla
 * no se apaga (`prevent-display-sleep`) hasta que lo vuelvas a pulsar, para
 * que puedas dejar el ordenador y seguir desde el móvil. Al abrir la app
 * siempre empieza apagado: nada se queda encendido sin que lo pidas.
 */
function setAwake(on: boolean): void {
  if (on && awakeBlocker === null) {
    awakeBlocker = powerSaveBlocker.start('prevent-display-sleep');
  } else if (!on && awakeBlocker !== null) {
    powerSaveBlocker.stop(awakeBlocker);
    awakeBlocker = null;
  }
  toWindow(IPC.awakeChanged, awakeState());
}

function awakeState(): AwakeState {
  return { active: awakeBlocker !== null && powerSaveBlocker.isStarted(awakeBlocker) };
}

/** El pid de cada CLI de alumno (con su tarea) y de tu terminal (con null). */
function processRoots(): Map<number, string | null> {
  const roots = new Map<number, string | null>(agents?.processes() ?? []);
  for (const pid of terminals?.pids() ?? []) roots.set(pid, null);
  return roots;
}

/** Manda un mensaje a la ventana, si sigue abierta. */
function toWindow(channel: string, message: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(channel, message);
  }
}

const TerminalSizeSchema = z.object({
  cols: z.number().int().min(2).max(500),
  rows: z.number().int().min(2).max(300),
});
/** El profesor tiene una sola terminal. */
const TEACHER_TERMINAL = 'profesor';

/**
 * La terminal del profesor: una shell en el repositorio del proyecto. La
 * ventana no elige la carpeta; la decide este proceso.
 */
function registerTerminals(repo: () => string | null): void {
  const live = createTerminals({
    onData: (_id, data) => toWindow(IPC.terminalData, { data }),
    onExit: () => toWindow(IPC.terminalExit, {}),
  });
  terminals = live;
  handle(IPC.terminalOpen, (input) => {
    const { cols, rows } = TerminalSizeSchema.parse(input);
    const cwd = repo();
    if (!cwd) throw new Error(texts().errors.noRepo);
    return live.open(TEACHER_TERMINAL, cwd, cols, rows);
  });
  handle(IPC.terminalInput, (data) => {
    live.write(TEACHER_TERMINAL, z.string().max(100_000).parse(data));
  });
  handle(IPC.terminalResize, (cols, rows) => {
    const size = TerminalSizeSchema.parse({ cols, rows });
    live.resize(TEACHER_TERMINAL, size.cols, size.rows);
  });
  handle(IPC.terminalClose, () => live.close(TEACHER_TERMINAL));
}

/**
 * El navegador de la app, para ver tu proyecto en localhost y señalar qué
 * cambiar. La ventana solo dice dónde va y qué dirección escribiste: la
 * dirección se valida aquí y solo se abren las de tu ordenador.
 */
function registerBrowser(): void {
  const live = createBrowser({
    window: () => BrowserWindow.getAllWindows()[0] ?? null,
    onState: (state) => toWindow(IPC.browserState, state),
    words: {
      get notLocal() {
        return texts().errors.browserNotLocal;
      },
      failed: (reason) => texts().errors.browserFailed(reason),
    },
  });
  browser = live;
  handle(IPC.browserOpen, (input) => live.open(z.string().max(2000).parse(input)));
  handle(IPC.browserBounds, (input) =>
    live.setBounds(input === null ? null : BrowserBoundsSchema.parse(input)),
  );
  handle(IPC.browserGo, (input) => live.go(BrowserActionSchema.parse(input)));
  handle(IPC.browserPick, () => live.pick());
  handle(IPC.browserCancelPick, () => live.cancelPick());
  handle(IPC.browserOutside, () => live.openOutside());
  handle(IPC.browserClose, () => live.close());
}

function rendererRoot(): string {
  return path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}`);
}

/** Sirve los archivos de la interfaz sin dejar salir de su carpeta. */
function serveRenderer(): void {
  protocol.handle(APP_SCHEME, (request) => {
    const url = new URL(request.url);
    if (url.host !== APP_HOST) return new Response('No encontrado', { status: 404 });
    const root = rendererRoot();
    const file = path.normalize(path.join(root, decodeURIComponent(url.pathname)));
    if (!file.startsWith(root + path.sep)) return new Response('Prohibido', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
}

/**
 * ¿Es una dirección de la propia interfaz? Se comparan protocolo y host, porque
 * para Node app://aula no tiene «origin» (lo trata como esquema no especial).
 */
function isOurUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  const ours = new URL(MAIN_WINDOW_VITE_DEV_SERVER_URL ?? `${APP_ORIGIN}/`);
  return url.protocol === ours.protocol && url.host === ours.host;
}

/** Solo la propia interfaz puede usar el IPC, nunca otra página. */
function fromOurPage(event: IpcMainInvokeEvent): boolean {
  const frameUrl = event.senderFrame?.url;
  return frameUrl !== undefined && isOurUrl(frameUrl);
}

/** Registra un canal que solo atiende a la propia interfaz. */
function handle(channel: string, handler: (...args: unknown[]) => unknown): void {
  ipcMain.handle(channel, (event, ...args: unknown[]) => {
    if (!fromOurPage(event)) throw new Error('Origen no permitido');
    return handler(...args);
  });
}

/** Cada proyecto tiene su profesor y su memoria; la memoria general vale para todos. */
const teacherKey = (repo: string) => `profesor:${repo}`;
const projectMemoryKey = (repo: string) => `memoria:proyecto:${repo}`;
const GENERAL_MEMORY_KEY = 'memoria:general';
const classroomKey = (repo: string) => `aula:${repo}`;
const vacationKey = (repo: string) => `vacaciones:${repo}`;
/** Lo último que Claude Code contó de tus límites: solo lo dice al trabajar. */
const CLAUDE_LIMITS_KEY = 'limites:claude';

/** El profesor contratado para un proyecto, o null si aún no hay ninguno. */
function teacherConfig(classroom: ClassroomStore, repo: string | null) {
  if (!repo) return null;
  try {
    const saved = classroom.getSetting(teacherKey(repo));
    const parsed = TeacherConfigSchema.safeParse(saved ? JSON.parse(saved) : null);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Las aulas que tienen profesor: la actual siempre, aunque esté sin contratar. */
function classroomList(classroom: ClassroomStore, current: string | null): ClassroomInfo[] {
  const list: ClassroomInfo[] = [];
  for (const { key, value } of classroom.settingsWithPrefix('profesor:')) {
    const project = key.slice('profesor:'.length);
    try {
      const parsed = TeacherConfigSchema.safeParse(JSON.parse(value));
      if (!parsed.success) continue;
      const room: ClassroomInfo = {
        path: project,
        animal: parsed.data.animal,
        vacation: classroom.getSetting(vacationKey(project)) === '1',
        current: project === current,
      };
      list.push(room);
      if (!room.current) {
        const saved = ClassroomStateSchema.safeParse(
          JSON.parse(classroom.getSetting(classroomKey(project)) ?? 'null'),
        );
        if (saved.success) {
          room.pending = activeNotices(saved.data).map((n) => {
            const task = saved.data.tasks.find((x) => x.id === n.taskId);
            return {
              ...n,
              title: task?.title ?? '',
              owner:
                task?.teacher?.name ??
                saved.data.agents.find((x) => x.id === task?.agentId)?.name ??
                '',
            };
          });
          const lastWeek = new Date(completionPeriod(Date.now(), true));
          lastWeek.setDate(lastWeek.getDate() - 7);
          room.usageRows = periodRows(saved.data, +lastWeek);
          room.savedAt = Number(classroom.getSetting('saved:' + project) ?? 0);
        }
      }
    } catch {
      // Un ajuste roto (o un profesor trasladado, que deja '') no es un aula.
    }
  }
  if (current && !list.some((c) => c.current))
    list.push({
      path: current,
      animal: null,
      vacation: classroom.getSetting(vacationKey(current)) === '1',
      current: true,
    });
  return list;
}

function readMemory(classroom: ClassroomStore, repo: string | null): TeacherMemory {
  const parsed = TeacherMemorySchema.safeParse({
    general: classroom.getSetting(GENERAL_MEMORY_KEY) ?? '',
    proyecto: repo ? (classroom.getSetting(projectMemoryKey(repo)) ?? '') : '',
  });
  return parsed.success ? parsed.data : EMPTY_MEMORY;
}

function writeMemory(classroom: ClassroomStore, repo: string, memory: TeacherMemory): void {
  classroom.setSetting(GENERAL_MEMORY_KEY, memory.general);
  classroom.setSetting(projectMemoryKey(repo), memory.proyecto);
}

/** El dictado con Whisper local: estado, modelo, instalación y transcribir. */
function registerDictation(whisper: Whisper): void {
  handle(IPC.dictationStatus, () => whisper.status());
  handle(IPC.dictationSave, (input) => whisper.save(DictationSettingsSchema.parse(input)));
  handle(IPC.dictationDownload, (input) => whisper.download(WhisperModelIdSchema.parse(input)));
  handle(IPC.dictationCancel, () => whisper.cancelDownload());
  handle(IPC.dictationRemove, (input) => whisper.removeModel(WhisperModelIdSchema.parse(input)));
  handle(IPC.dictationInstall, () => whisper.install());
  // En el Mac, la primera vez sale la ventana de macOS pidiendo el micro.
  handle(IPC.dictationMic, async () =>
    process.platform === 'darwin' ? systemPreferences.askForMediaAccess('microphone') : true,
  );
  handle(IPC.dictationTranscribe, (input) => {
    if (!(input instanceof Uint8Array)) return { ok: false, reason: 'audio', detail: null };
    return whisper.transcribe(input);
  });
}

function registerIpc(
  classroom: ClassroomStore,
  manager: AgentManager,
  owl: ReturnType<typeof createTeacher>,
): void {
  const repo = () => classroom.getSetting('repo');
  handle(IPC.teacherConfigGet, () => teacherConfig(classroom, repo()));
  handle(IPC.teacherConfigSet, (input) => {
    const current = repo();
    if (!current) throw new Error(texts().errors.noRepo);
    // Contratar uno nuevo solo si queda sitio; ajustar el que ya hay, siempre.
    if (
      !teacherConfig(classroom, current) &&
      teacherCount(classroomList(classroom, current)) >= MAX_TEACHERS
    )
      throw new Error(texts().errors.tooManyTeachers(MAX_TEACHERS));
    classroom.setSetting(teacherKey(current), JSON.stringify(TeacherConfigSchema.parse(input)));
  });
  handle(IPC.teacherModels, () => teacherModels());
  // Los animales que ya son profesor de otro proyecto: no se pueden contratar aquí.
  handle(IPC.teacherTaken, () => {
    const current = repo();
    const taken = new Set<string>();
    for (const { key, value } of classroom.settingsWithPrefix('profesor:')) {
      if (current && key === teacherKey(current)) continue;
      try {
        const parsed = TeacherConfigSchema.safeParse(JSON.parse(value));
        if (parsed.success) taken.add(parsed.data.animal);
      } catch {
        // Un ajuste roto no ocupa ningún animal.
      }
    }
    return [...taken];
  });
  handle(IPC.teacherMemoryGet, () => readMemory(classroom, repo()));
  handle(IPC.teacherMemorySet, (input) => {
    const current = repo();
    if (!current) throw new Error(texts().errors.noRepo);
    writeMemory(classroom, current, TeacherMemorySchema.parse(input));
  });
  // Solo el resumen de cada skill: el SKILL.md entero lo lee el profesor si lo necesita.
  handle(IPC.teacherSkills, async () => {
    const current = repo();
    return current ? findSkills(current) : [];
  });
  handle(IPC.principalGet, () => classroom.getSetting('director') ?? '');
  handle(IPC.principalSet, (input) => {
    classroom.setSetting('director', PrincipalNameSchema.parse(input));
  });
  handle(IPC.dictationStart, () => startDictation());
  // El historial de conversaciones es del proyecto elegido; sin proyecto, vacío.
  handle(IPC.historyList, () => {
    const current = repo();
    return current ? classroom.listConversations(current) : [];
  });
  handle(IPC.historyGet, (input) => {
    const current = repo();
    return current ? classroom.getConversation(current, z.string().max(64).parse(input)) : null;
  });
  handle(IPC.historySave, (input) => {
    const current = repo();
    if (current) classroom.saveConversation(current, ChatSessionSchema.parse(input));
  });
  handle(IPC.teacherStop, () => owl.stop());
  handle(IPC.teacherAsk, async (input): Promise<TeacherResult> => {
    const request = TeacherAskSchema.parse(input);
    const current = repo();
    if (!current) {
      return {
        ok: false,
        answer: null,
        error: texts().errors.noRepo,
        sessionId: null,
        usage: null,
        model: null,
        remembered: [],
        memoryFull: [],
      };
    }
    teacherTurns += 1;
    updateDock();
    const turn = await owl.ask(request, current).finally(() => {
      teacherTurns -= 1;
      updateDock();
    });
    if (request.config.provider === 'codex') void limits?.refresh();
    const wanted = turn.answer?.remember ?? [];
    if (wanted.length === 0) return { ...turn, remembered: [], memoryFull: [] };
    const result = remember(readMemory(classroom, current), wanted);
    writeMemory(classroom, current, result.memory);
    return { ...turn, remembered: result.saved, memoryFull: result.full };
  });

  handle(IPC.load, () => {
    try {
      return classroom.load();
    } catch (error) {
      return closeUnreadable(error);
    }
  });
  const alertsFor = createAlerts();
  const openAlerts = new Set<Notification>();
  /** Lo guardado antes, para comparar. Si no se puede leer, no se avisa de nada. */
  const savedClassroom = () => {
    try {
      return classroom.load();
    } catch {
      return null;
    }
  };
  handle(IPC.save, (input, wanted) => {
    const parsed = ClassroomStateSchema.safeParse(input);
    if (!parsed.success) throw new Error(texts().errors.badClassroom);
    // Unos avisos mal pedidos nunca impiden guardar.
    const request = AlertRequestSchema.safeParse(wanted);
    const project = repo();
    const alerts = project
      ? alertsFor(project, parsed.data, savedClassroom, request.success ? request.data : null)
      : [];
    classroom.save(parsed.data);
    if (alerts.length === 0 || !project || !Notification.isSupported()) return;
    for (const { key, title, body } of alerts) {
      try {
        const notice = new Notification({ title, body, silent: true });
        // Sin guardarlo, puede desaparecer de memoria y pulsarlo no haría nada.
        openAlerts.add(notice);
        notice.on('close', () => openAlerts.delete(notice));
        notice.on('click', () => {
          openAlerts.delete(notice);
          const win = BrowserWindow.getAllWindows()[0];
          win?.show();
          win?.focus();
          win?.webContents.send(IPC.noticeClick, { repo: project, key });
        });
        notice.on('failed', () => {
          openAlerts.delete(notice);
          console.warn('Notificación no disponible');
        });
        notice.show();
      } catch {
        console.warn('Notificación no disponible');
      }
    }
  });

  let integrating = false;
  handle(IPC.integrate, async (project, input, commit, operation, language) => {
    const id = TaskIdSchema.parse(input);
    const source = () =>
      classroom
        .load()
        ?.tasks.find(
          (x) => x.id === id && x.approval?.commit === commit && x.status === 'terminada',
        );
    const valid = () => !!source() && project === repo() && !manager.isRunning(id);
    const task = source();
    if (!task || !valid() || integrating || typeof project !== 'string')
      throw new Error(texts().errors.noDelivery);
    integrating = true;
    try {
      return await integrate(
        project,
        task,
        Operation.parse(operation),
        async (detail) =>
          (
            await dialog.showMessageBox({
              type: 'warning',
              message: 'Git · ' + id,
              detail,
              buttons: [texts().cancel, 'OK'],
              defaultId: 0,
              cancelId: 0,
            })
          ).response === 1,
        valid,
        undefined,
        LanguageSchema.parse(language),
      );
    } finally {
      integrating = false;
    }
  });
  handle(IPC.languageSet, (input) => setLanguage(LanguageSchema.parse(input), languageFile()));
  handle(IPC.repoGet, () => classroom.getSetting('repo'));
  /**
   * Deja el aula actual guardada con su proyecto y trae la de `root` (o null
   * si es la primera vez). Con `move`, el profesor se va con él si allí no hay.
   */
  function switchClassroom(leaving: string | null, root: string, input: unknown, move: boolean) {
    let state: ClassroomState | null = null;
    let teacherMoved = false;
    if (leaving) {
      const current = ClassroomStateSchema.safeParse(input);
      // Si lo que manda la ventana no vale, se guarda lo último que había: nunca se pierde.
      const kept = current.success ? current.data : classroom.load();
      if (kept) {
        classroom.setSetting(classroomKey(leaving), JSON.stringify(kept));
        classroom.setSetting('saved:' + leaving, String(Date.now()));
      }
      state = classroom.loadSetting(classroomKey(root));
      const ours = teacherConfig(classroom, leaving);
      if (move && ours && !teacherConfig(classroom, root)) {
        classroom.setSetting(teacherKey(root), JSON.stringify(ours));
        classroom.setSetting(teacherKey(leaving), '');
        teacherMoved = true;
      }
    }
    classroom.setSetting('repo', root);
    return { path: root, error: null, state, teacherMoved };
  }

  /**
   * Elegir proyecto, abrir un aula nueva o trasladar al profesor a otro. Cada
   * proyecto guarda su aula (pizarra, alumnos e historial): la del proyecto que
   * se deja se queda guardada y vuelve al regresar. Al trasladar, si el
   * proyecto nuevo no tiene profesor, el actual se va con él; si ya tiene, se
   * queda cada uno en el suyo. Un aula nueva nunca se lleva al profesor.
   */
  handle(IPC.repoChoose, async (input, mode, hire) => {
    const move = mode !== 'nueva';
    const leaving = classroom.getSetting('repo');
    const window = BrowserWindow.getFocusedWindow();
    const options = {
      title: !leaving
        ? texts().project.choose
        : move
          ? texts().project.move
          : texts().project.newClassroom,
      properties: ['openDirectory' as const],
    };
    const picked = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    const same = { path: leaving, error: null, state: null, teacherMoved: false };
    const folder = picked.filePaths[0];
    if (picked.canceled || !folder) return same;
    return enterProject(folder, input, mode, hire);
  });

  /**
   * Conectar un repositorio de GitHub: se clona en la carpeta que elijas y se
   * entra en él como en cualquier otro proyecto (mismas reglas que elegirlo).
   */
  handle(IPC.repoClone, async (source, input, mode, hire) => {
    const leaving = classroom.getSetting('repo');
    const same = { path: leaving, error: null, state: null, teacherMoved: false };
    const parsed = parseGithubSource(z.string().max(300).parse(source));
    if (!parsed) return { ...same, error: texts().errors.notGithub };
    const window = BrowserWindow.getFocusedWindow();
    const options = {
      title: texts().project.cloneWhere(parsed.name),
      buttonLabel: texts().project.cloneHere,
      properties: ['openDirectory' as const, 'createDirectory' as const],
    };
    const picked = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    const parent = picked.filePaths[0];
    if (picked.canceled || !parent) return same;
    const cloned = await cloneRepo(parsed, parent);
    if (!cloned.ok) return { ...same, error: cloned.error };
    return enterProject(cloned.path, input, mode, hire);
  });

  handle(IPC.githubAccount, () => githubAccount());

  /** Si el repositorio trae programas para Claude Code, avisa antes de entrar. Una vez, salvo que cambien. */
  async function acceptPrograms(root: string): Promise<boolean> {
    const { files, mark } = await repoPrograms(root);
    const key = `programas:${root}`;
    if (files.length === 0 || classroom.getSetting(key) === mark) return true;
    const window = BrowserWindow.getFocusedWindow();
    const options = {
      type: 'warning' as const,
      message: texts().project.programs,
      detail: texts().project.programsDetail(files.join(', ')),
      buttons: [texts().cancel, texts().project.open],
      defaultId: 0,
      cancelId: 0,
    };
    const { response } = window
      ? await dialog.showMessageBox(window, options)
      : await dialog.showMessageBox(options);
    if (response !== 1) return false;
    classroom.setSetting(key, mark);
    return true;
  }

  /** Entra en el proyecto de esa carpeta: guarda el aula que se deja y trae la suya. */
  async function enterProject(folder: string, input: unknown, mode: unknown, hire: unknown) {
    const move = mode !== 'nueva';
    const leaving = classroom.getSetting('repo');
    const same = { path: leaving, error: null, state: null, teacherMoved: false };
    const root = await repoRoot(folder);
    if (!root) return { ...same, error: texts().errors.notGitFolder };
    if (root === leaving) return same;
    if (!(await acceptPrograms(root))) return same;
    const result = switchClassroom(leaving, root, input, move);
    // Un profesor nuevo se queda en el proyecto que elijas, si aún no tiene uno.
    const newTeacher = TeacherConfigSchema.safeParse(hire);
    if (!move && newTeacher.success && !teacherConfig(classroom, root)) {
      if (teacherCount(classroomList(classroom, root)) < MAX_TEACHERS) {
        classroom.setSetting(teacherKey(root), JSON.stringify(newTeacher.data));
        return { ...result, hired: true };
      }
    }
    return { ...result, hired: false };
  }

  /** Las aulas con profesor, para la barra lateral. */
  handle(IPC.classroomsList, () => classroomList(classroom, repo()));

  /** Pasar a otra aula que ya tiene profesor, sin selector de carpetas. */
  handle(IPC.classroomOpen, (target, input) => {
    const root = z.string().parse(target);
    const leaving = repo();
    if (root === leaving || !teacherConfig(classroom, root))
      return { path: leaving, error: null, state: null, teacherMoved: false };
    return switchClassroom(leaving, root, input, false);
  });

  handle(IPC.vacationSet, (input) => {
    const current = repo();
    if (current) classroom.setSetting(vacationKey(current), z.boolean().parse(input) ? '1' : '');
  });

  /**
   * Jubilar al profesor de este proyecto: se borra él, la memoria del
   * proyecto, el aula guardada y sus conversaciones. Lo confirma un diálogo
   * del sistema, que solo tu clic puede aceptar (ni el modelo ni la ventana).
   */
  handle(IPC.teacherRetire, () => {
    const current = repo();
    const config = teacherConfig(classroom, current);
    if (!current || !config) return false;
    const name = path.basename(current);
    const options = {
      type: 'warning' as const,
      buttons: [texts().cancel, texts().retire.confirm],
      defaultId: 0,
      cancelId: 0,
      title: texts().retire.title,
      message: texts().retire.message(animalText(config.animal), name),
      detail: texts().retire.detail,
    };
    const window = BrowserWindow.getFocusedWindow();
    const choice = window
      ? dialog.showMessageBoxSync(window, options)
      : dialog.showMessageBoxSync(options);
    if (choice !== 1) return false;
    classroom.deleteSetting(teacherKey(current));
    classroom.deleteSetting(projectMemoryKey(current));
    classroom.deleteSetting(classroomKey(current));
    classroom.deleteSetting(vacationKey(current));
    classroom.deleteConversations(current);
    return true;
  });

  handle(IPC.repoFiles, async (query, offset) => {
    const repo = classroom.getSetting('repo');
    if (!repo) return { files: [], total: 0, changed: [] };
    const [list, changed] = await Promise.all([
      query === undefined
        ? listFiles(repo)
        : listFiles(
            repo,
            80,
            z.string().max(500).parse(query),
            z.number().int().nonnegative().default(0).parse(offset),
          ),
      changedFiles(repo),
    ]);
    return { ...list, changed };
  });
  /**
   * Leer y guardar archivos en la columna central. La raíz es tu repositorio o
   * la carpeta de la tarea; con el alumno trabajando todavía, solo se lee.
   */
  function fileRoot(taskId: string | null): { root: string; readOnly: string | null } {
    const repo = classroom.getSetting('repo');
    if (!repo) throw new Error(texts().errors.noRepo);
    if (taskId === null) return { root: repo, readOnly: null };
    const task = classroom.load()?.tasks.find((x) => x.id === taskId);
    if (!task || task.discarded) throw new Error(texts().errors.noTask);
    const folder = manager.taskFolder(taskId);
    if (!folder) throw new Error(texts().errors.taskFolderGone);
    return {
      root: folder,
      readOnly:
        task.status !== 'en_revision' || manager.isRunning(taskId)
          ? texts().errors.studentWorking
          : null,
    };
  }
  handle(IPC.fileRead, async (input) => {
    const { path, taskId, branch } = FileSourceSchema.parse(input);
    const repo = classroom.getSetting('repo');
    // Tarea ya aprobada: su carpeta no existe, pero sus cambios siguen en su rama.
    if (repo && taskId && branch && !manager.taskFolder(taskId)) {
      if (
        !classroom
          .load()
          ?.tasks.some((t) => t.id === taskId && t.branch === branch && t.status === 'terminada')
      )
        throw new Error(texts().errors.noBranch);
      return readBranchFile(repo, branch, path);
    }
    const { root, readOnly } = fileRoot(taskId);
    return readProjectFile(root, path, readOnly);
  });
  handle(IPC.fileWrite, async (input) => {
    const { path, taskId, content, version } = FileWriteRequestSchema.parse(input);
    const { root, readOnly } = fileRoot(taskId);
    if (readOnly) return { ok: false, error: readOnly };
    return writeProjectFile(root, path, content, version);
  });
  handle(IPC.fileOpen, async (input) => {
    const repo = classroom.getSetting('repo');
    const file = repo ? insideRepo(repo, z.string().min(1).max(1000).parse(input)) : null;
    if (!file || !existsSync(file)) throw new Error(texts().errors.notInRepo);
    if (statSync(file).isDirectory()) {
      shell.showItemInFolder(file);
      return { chooseEditor: null };
    }
    // El código va a tu editor (el que elegiste): abrirlo ahí no lo ejecuta.
    if (!isMedia(file)) {
      const plan = editorPlan(classroom.getSetting('editor'), detectEditors());
      // La primera vez (o si ya no está instalado), la ventana te pregunta cuál.
      if (plan && 'ask' in plan) return { chooseEditor: plan.ask };
      if (plan && (await openInEditor(file, plan.open))) return { chooseEditor: null };
    }
    // Lo demás, con su programa, salvo lo que se pueda ejecutar: eso solo en el Finder.
    if (isRunnable(file)) shell.showItemInFolder(file);
    else {
      const error = await shell.openPath(file);
      if (error) shell.showItemInFolder(file);
    }
    return { chooseEditor: null };
  });
  handle(IPC.editorsGet, () => ({
    installed: detectEditors(),
    chosen: classroom.getSetting('editor'),
  }));
  handle(IPC.editorSet, (input) => {
    const app = z.string().min(1).max(100).parse(input);
    // Solo uno de los que hay: nunca un nombre cualquiera que llegue de la ventana.
    if (!detectEditors().includes(app)) throw new Error(texts().errors.noEditor);
    classroom.setSetting('editor', app);
  });
  handle(IPC.levelsGet, () => parseLevels(classroom.getSetting('niveles')));
  handle(IPC.levelsSet, (input) => {
    classroom.setSetting('niveles', JSON.stringify(LevelTableSchema.parse(input)));
  });

  handle(IPC.clis, async () => {
    await pathReady;
    return cliStatus();
  });
  handle(IPC.aboutGet, () => ({ version: app.getVersion(), electron: process.versions.electron }));
  handle(IPC.legalOpen, async (input) => {
    const file = legalFile(LegalDocSchema.parse(input), {
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath(),
    });
    if (!existsSync(file)) return false;
    // Texto y HTML: se abren con su programa (TextEdit, el navegador), sin ejecutar nada.
    return (await shell.openPath(file)) === '';
  });
  handle(IPC.limitsGet, () => limits?.refresh() ?? null);
  handle(IPC.agentStart, (input) => {
    const request = StartAgentRequestSchema.parse(input);
    manager.start(request);
    updateDock();
  });
  handle(IPC.agentStop, (input) => manager.stop(TaskIdSchema.parse(input)));
  handle(IPC.agentAnswer, (taskId, allow, instruction) => {
    manager.answer(
      TaskIdSchema.parse(taskId),
      z.boolean().parse(allow),
      z.string().max(500).optional().parse(instruction),
    );
  });
  function delivery(input: unknown) {
    const id = TaskIdSchema.parse(input);
    const task = classroom
      .load()
      ?.tasks.find((x) => x.id === id && x.status === 'en_revision' && !x.discarded);
    if (!task?.branch || manager.isRunning(id)) throw new Error(texts().errors.noDelivery);
    const index = task.restoredTo
      ? task.checkpoints.findIndex((x) => x.sha === task.restoredTo)
      : task.checkpoints.length - 1;
    return {
      task,
      branch: BranchSchema.parse(task.branch),
      point: task.checkpoints[index],
      previous: task.checkpoints[index - 1],
    };
  }
  const opinions = new Map<string, AbortController>();
  app.on('will-quit', () => {
    for (const turn of opinions.values()) turn.abort();
  });
  handle(IPC.opinion, async (project, input, sha, cancel) => {
    const id = TaskIdSchema.parse(input);
    if (typeof project !== 'string' || repo() !== project)
      throw new Error(texts().errors.noProject);
    const key = JSON.stringify([project, id, sha]);
    if (z.boolean().parse(cancel)) {
      opinions.get(key)?.abort();
      return null;
    }
    const { task, point, branch } = delivery(id);
    const dir = manager.taskFolder(id);
    if (!dir || !point || point.sha !== sha || opinions.has(key))
      throw new Error(texts().errors.noDelivery);
    const controller = new AbortController();
    opinions.set(key, controller);
    try {
      const patch = await compareDelivery(
        project,
        dir,
        branch,
        point.sha,
        'original',
        undefined,
        undefined,
      );
      const provider = task.providerId === 'codex' ? 'claude' : 'codex';
      const accepted = await dialog.showMessageBox({
        type: 'question',
        message: provider + ' · ' + id,
        detail: texts().opinion(project, point.sha, patch.length),
        buttons: [texts().cancel, 'OK'],
        defaultId: 0,
        cancelId: 0,
      });
      if (!accepted.response || controller.signal.aborted) return null;
      if (project !== repo() || delivery(id).point?.sha !== sha)
        throw new Error(texts().errors.deliveryChanged);
      return { sha: point.sha, ...(await opinion(provider, patch, controller.signal)) };
    } finally {
      opinions.delete(key);
    }
  });
  handle(IPC.taskFiles, async (project, input, sha, offset) => {
    const { branch, point } = delivery(input);
    if (!point || point.sha !== sha || project !== repo())
      throw new Error(texts().errors.noDelivery);
    return deliveryFiles(
      z.string().parse(project),
      branch,
      point.sha,
      z.number().int().nonnegative().parse(offset),
    );
  });
  handle(IPC.taskPatch, async (input, options) => {
    const { task, branch, point, previous } = delivery(input);
    if (!options) return manager.patch(task.id);
    const query = z
      .object({
        project: z.string(),
        sha: z.string(),
        base: z.enum(['original', 'current', 'previous']),
        index: z.number().int().min(-1),
      })
      .parse(options);
    const dir = manager.taskFolder(task.id);
    if (query.project !== repo() || point?.sha !== query.sha)
      throw new Error(texts().errors.noDelivery);
    const file =
      query.index < 0
        ? undefined
        : (await deliveryFiles(query.project, branch, point.sha, query.index)).files[0]?.path;
    if (
      !dir ||
      query.project !== repo() ||
      point?.sha !== query.sha ||
      (query.index >= 0 && !file) ||
      (query.base === 'previous' && !previous)
    )
      throw new Error(texts().errors.noComparison);
    return compareDelivery(query.project, dir, branch, point.sha, query.base, previous?.sha, file);
  });

  handle(IPC.portsList, () => openPorts(processRoots()));
  handle(IPC.portOpen, async (input) => {
    await shell.openExternal(`http://localhost:${PortNumberSchema.parse(input)}/`);
  });
  handle(IPC.portStop, async (input) => {
    const pid = z.number().int().positive().parse(input);
    // Solo un programa que sigue escuchando y es de un alumno o de tu terminal.
    const ours = (await openPorts(processRoots())).some((port) => port.pid === pid);
    if (!ours) return { ok: false, error: texts().errors.programGone };
    try {
      process.kill(pid, 'SIGTERM');
      return { ok: true, error: null };
    } catch (error) {
      return { ok: false, error: String(error).slice(0, 300) };
    }
  });
  handle(IPC.cliVersions, () => cliVersions());
  handle(IPC.cliUpdate, async (input) => {
    const provider = RealProviderSchema.parse(input);
    // Cambiarle el CLI a un alumno a mitad de turno podría romperle la sesión.
    if (manager.runningTasks().length > 0 || teacherTurns > 0) {
      return {
        ok: false,
        version: null,
        output: texts().errors.updateBusy,
      };
    }
    return updateCli(provider);
  });
  handle(IPC.sandboxSetup, () => setupWindowsSandbox());
  handle(IPC.awakeGet, () => awakeState());
  handle(IPC.prefsGet, () =>
    Object.fromEntries(
      classroom.settingsWithPrefix('pref:').map((x) => [x.key.slice('pref:'.length), x.value]),
    ),
  );
  handle(IPC.prefSet, (key, value) => {
    const name = 'pref:' + PrefKeySchema.parse(key);
    const parsed = PrefValueSchema.parse(value);
    if (parsed === null) classroom.deleteSetting(name);
    else classroom.setSetting(name, parsed);
  });
  handle(IPC.awakeSet, (input) => {
    setAwake(z.boolean().parse(input));
    return awakeState();
  });
  const cleaning = new Set<string>();
  handle(IPC.taskDiscard, async (taskId, branch, project, mode) => {
    try {
      const id = TaskIdSchema.parse(taskId);
      const task = classroom.load()?.tasks.find((t) => t.id === id);
      if (
        !project ||
        project !== repo() ||
        !task?.discarded ||
        !task.trashFrom ||
        task.branch !== branch ||
        cleaning.has(id) ||
        String(branch).split('-')[0] !== 'tarea/' + id.toLowerCase()
      )
        throw new Error(texts().errors.checkTask);
      cleaning.add(id);
      try {
        await manager.discard(
          id,
          BranchSchema.parse(branch),
          z.enum(['recover', 'purge']).parse(mode) === 'recover',
        );
      } finally {
        cleaning.delete(id);
      }
      return { ok: true, error: null };
    } catch (error) {
      return {
        ok: false,
        error: String(error instanceof Error ? error.message : error).slice(0, 500),
      };
    }
  });
  handle(IPC.taskRestore, async (taskId, branch, sha, project) => {
    try {
      const current = delivery(taskId);
      if (
        project !== repo() ||
        branch !== current.branch ||
        !current.task.checkpoints.some((x) => x.sha === sha) ||
        cleaning.has(current.task.id)
      )
        throw new Error(texts().errors.noDelivery);
      cleaning.add(current.task.id);
      try {
        const done = await manager.restore(
          TaskIdSchema.parse(taskId),
          BranchSchema.parse(branch),
          ShaSchema.parse(sha),
        );
        return { ok: true, ...done };
      } finally {
        cleaning.delete(current.task.id);
      }
    } catch (error) {
      return {
        ok: false,
        error: String(error instanceof Error ? error.message : error).slice(0, 500),
      };
    }
  });
  handle(IPC.taskConfirm, async (taskId, message, project, sha) => {
    try {
      const { task, branch, point } = delivery(taskId);
      if (project !== repo() || (point?.sha ?? null) !== sha || cleaning.has(task.id))
        throw new Error(texts().errors.noDelivery);
      cleaning.add(task.id);
      try {
        const done = await manager.confirm(
          TaskIdSchema.parse(taskId),
          ConfirmMessageSchema.parse(message),
          { branch, tree: point?.tree },
        );
        return { ok: true, error: null, ...done };
      } finally {
        cleaning.delete(task.id);
      }
    } catch (error) {
      return {
        ok: false,
        error: String(error instanceof Error ? error.message : error).slice(0, 500),
      };
    }
  });
}

function lockDown(): void {
  // Solo el micro, para el dictado, y solo para la propia interfaz (nunca para
  // el navegador de la app ni para la cámara). Nada más: ni notificaciones, ni…
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const audioOnly =
      'mediaTypes' in details &&
      (details.mediaTypes ?? []).length > 0 &&
      (details.mediaTypes ?? []).every((type) => type === 'audio');
    callback(
      permission === 'media' &&
        audioOnly &&
        !isBrowserContents(contents) &&
        isOurUrl(details.requestingUrl),
    );
  });
  session.defaultSession.setPermissionCheckHandler((contents, permission, origin, details) =>
    Boolean(
      permission === 'media' &&
      details.mediaType === 'audio' &&
      contents &&
      !isBrowserContents(contents) &&
      isOurUrl(origin),
    ),
  );

  app.on('web-contents-created', (_event, contents) => {
    // El navegador de la app lleva sus propias reglas (electron/browser.ts).
    if (isBrowserContents(contents)) return;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event, url) => {
      if (!isOurUrl(url)) event.preventDefault();
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: 'Chalkteacher',
    backgroundColor: '#0b0f0d',
    show: false,
    // Fuera del Mac, la ventana lleva su icono, y el menú de Electron sale solo con Alt.
    ...(process.platform === 'darwin' ? {} : { icon: iconPath('icono.png') }),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });
  window.once('ready-to-show', () => window.show());
  // Su navegador va dentro de la ventana: se cierra con ella.
  window.on('closed', () => browser?.close());

  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) void window.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  else void window.loadURL(`${APP_ORIGIN}/index.html`);
}

/** Dónde se recuerda el idioma, aparte de la pizarra (electron/language.ts). */
const languageFile = () => path.join(app.getPath('userData'), 'idioma');

/** Con la pizarra sin leer no se sigue: un guardado encima la borraría. */
function closeUnreadable(error: unknown): null {
  console.error('No se pudo leer la pizarra', error);
  dialog.showErrorBox(texts().unreadable.title, texts().unreadable.detail(app.getPath('userData')));
  app.exit(1);
  return null;
}

function openClassroom(): ClassroomStore | null {
  try {
    return openStore(path.join(app.getPath('userData'), 'chalkteacher.db'), {
      backupDir: path.join(app.getPath('userData'), 'backups'),
      onSetAside: tellSetAside,
    });
  } catch (error) {
    return closeUnreadable(error);
  }
}

/** Cuenta lo que se ha apartado por estar dañado y dónde está la copia de antes. */
function tellSetAside(pieces: SetAside[], copy: string | null): void {
  const tasks = pieces.map((p) => p.what).filter((what) => /^T\d+$/.test(what));
  const others = pieces.length - tasks.length;
  const words = texts().setAside;
  const options = {
    type: 'warning' as const,
    buttons: copy ? [words.ok, words.showCopy] : [words.ok],
    defaultId: 0,
    cancelId: 0,
    title: words.title,
    message: tasks.length > 0 ? words.tasks(tasks) : words.part,
    detail: [
      words.rest,
      ...(tasks.length > 0 ? [words.branches, ...(others > 0 ? [words.others] : [])] : []),
      ...(copy ? [words.copy(copy)] : []),
    ].join('\n\n'),
  };
  const window = BrowserWindow.getAllWindows()[0];
  void (window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options)).then(
    ({ response }) => {
      if (response === 1 && copy) shell.showItemInFolder(copy);
    },
  );
}

/** Las tareas que esperan tu permiso en el aula guardada (sin CLI que parar). */
function waitingForYou(classroom: ClassroomStore): string[] {
  const parsed = ClassroomStateSchema.safeParse(classroom.load());
  if (!parsed.success) return [];
  return parsed.data.tasks
    .filter((t) => t.status === 'en_marcha' && t.permission?.state === 'pendiente')
    .map((t) => t.id);
}

ignoreProgramsInFolder();
// Las notificaciones de Windows llegan a nombre del acceso directo que crea el instalador.
if (process.platform === 'win32') app.setAppUserModelId(WINDOWS_APP_ID);

// Antes que nada (también antes del candado de instancia): la app instalada y la
// de desarrollo guardan sus datos en carpetas distintas. Si se pasa
// --user-data-dir (las pruebas), manda esa carpeta.
if (!app.commandLine.hasSwitch('user-data-dir')) {
  app.setPath('userData', dataFolder(app.getPath('appData'), app.isPackaged));
}

// En Linux, el nombre con el que el escritorio reconoce la app instalada: el de
// su acceso directo (scripts/make-deb.mjs). Sin él, la ventana y los avisos salen
// como «chalkteacher-orchestrator» y sin su icono.
if (process.platform === 'linux' && app.isPackaged) {
  app.setName('Chalkteacher');
  app.setDesktopName('chalkteacher.desktop');
}

const installing = installerStep(process.argv, process.execPath);

// Una sola instancia: abrirla otra vez trae la ventana que ya hay.
if (installing !== undefined) {
  runInstallerStep(installing, () => app.quit());
} else if (!app.requestSingleInstanceLock()) {
  // Ya hay una abierta (quizá de otro «npm run app»): se avisa y esa trae su ventana.
  console.log(
    'Chalkteacher ya está abierta: uso esa ventana. Ciérrala del todo para arrancar de nuevo.',
  );
  app.quit();
} else {
  app.on('second-instance', () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    } else if (app.isReady()) {
      // En el Mac la app sigue viva sin ventanas al cerrarla: si no, no se vería nada.
      createWindow();
    }
  });

  void app.whenReady().then(() => {
    lockDown();
    serveRenderer();
    loadLanguage(languageFile());
    const classroom = openClassroom();
    if (!classroom) return;
    store = classroom;
    // Lo de los alumnos va numerado y en lotes: la ventana no repinta por cada línea.
    const studentFeed = createFeed({ send: (batch) => toWindow(IPC.agentFeed, batch) });
    feed = studentFeed;
    guard = createGuard({
      onWaitingChange: () => updateDock(),
      onAsk: (taskId, request) => studentFeed.ask(taskId, request),
      busy: (taskId, path) => agents?.busy(taskId, path) ?? null,
      onBlocked: (taskId, text) =>
        studentFeed.event(taskId, { kind: 'aviso', text: text.slice(0, 2000) }),
    });
    limits = createLimits({
      codexHome: process.env['CODEX_HOME'] ?? path.join(homedir(), '.codex'),
      load: () => classroom.getSetting(CLAUDE_LIMITS_KEY),
      save: (value) => classroom.setSetting(CLAUDE_LIMITS_KEY, value),
      onChange: (snapshot) => toWindow(IPC.limitsChanged, snapshot),
    });
    agents = createAgentManager({
      guard,
      sandbox: () => sandboxState(),
      reachable: folderReachable,
      worktreeRoot: path.join(app.getPath('userData'), 'worktrees'),
      repo: () => classroom.getSetting('repo'),
      onEvent: (taskId: string, event: LiveEvent) => {
        // Los límites no son de la tarea: van a la barra de límites.
        if (event.kind === 'cuota') limits?.recordClaude(event.limits);
        else studentFeed.event(taskId, event);
      },
      onDone: (taskId: string, result: RunResult) => {
        updateDock();
        // Codex apunta sus límites en su sesión al acabar cada turno: se leen antes de
        // dar el turno por acabado, para que el reparto no empiece otra tarea sin saberlo.
        const read = limits?.refresh() ?? Promise.resolve();
        // Un fallo puede ser una sesión caducada: igual, antes de que empiece la siguiente.
        const checked = result.ok
          ? null
          : cliStatus().then((status) => toWindow(IPC.clisChanged, status));
        const enough = new Promise((resolve) => setTimeout(resolve, LIMITS_WAIT_MS));
        void Promise.race([Promise.allSettled([read, checked]), enough]).finally(() =>
          studentFeed.done(taskId, result),
        );
      },
      model: configuredModel,
      // Lo entregado sin aprobar sigue marcado: otro alumno no lo pisa sin avisar.
      pending: () => pendingFiles(classroom.load()?.tasks ?? []),
    });
    teacher = createTeacher({
      dataDir: app.getPath('userData'),
      onActivity: (text) => toWindow(IPC.teacherActivity, { text }),
      onLimits: (found) => limits?.recordClaude(found),
      memory: (repo) => readMemory(classroom, repo),
      skills: (repo) => findSkills(repo),
    });
    setupDock(agents, guard);
    registerIpc(classroom, agents, teacher);
    registerDictation(
      createWhisper({
        dataDir: app.getPath('userData'),
        getSetting: (key) => classroom.getSetting(key),
        setSetting: (key, value) => classroom.setSetting(key, value),
        notify: (status) => toWindow(IPC.dictationChanged, status),
      }),
    );
    const studentGuard = guard;
    const manager = agents;
    handle(IPC.agentSnapshot, () =>
      studentFeed.snapshot(manager.runningTasks(), (taskId) => studentGuard.asking(taskId)),
    );
    registerTerminals(() => classroom.getSetting('repo'));
    registerBrowser();
    limits.start();
    pathReady = adoptLoginShellPath();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  // Si el proceso termina sin pasar por will-quit (una señal, un fallo), que no
  // quede ningún CLI ni nada de lo suyo suelto.
  process.on('exit', killAllTrees);

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  /**
   * Antes de salir (⌘Q, o cerrar la última ventana fuera del Mac): si hay
   * alumnos trabajando o esperando tu permiso, se pregunta. Si sales igual,
   * se paran y al volver podrás reanudarlos donde lo dejaron.
   */
  let quitConfirmed = false;
  app.on('before-quit', (event) => {
    if (quitConfirmed || !agents || !store) return;
    const message = quitWarning(agents.runningTasks(), waitingForYou(store), texts().quit);
    if (!message) return;
    event.preventDefault();
    const options = {
      type: 'warning' as const,
      buttons: [texts().quit.stay, texts().quit.leave],
      defaultId: 0,
      cancelId: 0,
      title: texts().quit.title,
      message: message.title,
      detail: message.detail,
    };
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const choice = window
      ? dialog.showMessageBoxSync(window, options)
      : dialog.showMessageBoxSync(options);
    if (choice === 1) {
      quitConfirmed = true;
      app.quit();
    }
  });

  app.on('will-quit', () => {
    // En el acto: después de salir no habrá nadie para obligarles a parar.
    agents?.stopAll(true);
    guard?.close();
    teacher?.stop();
    limits?.stop();
    feed?.close();
    terminals?.closeAll();
    browser?.close();
    store?.close();
    store = null;
  });
}
