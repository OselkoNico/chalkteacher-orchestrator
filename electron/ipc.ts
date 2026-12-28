import type {
  FileReadResult,
  FileSource,
  FileWriteRequest,
  FileWriteResult,
} from '../src/core/files';
import type {
  CliStatus,
  FeedBatch,
  FeedSnapshot,
  RealProvider,
  SandboxSetup,
  StartAgentRequest,
} from '../src/core/live';
import type { AwakeState, CliUpdateResult, CliVersions, OpenPort } from '../src/core/system';
import type {
  TeacherActivity,
  TeacherConfig,
  TeacherMemory,
  TeacherModels,
  TeacherResult,
} from '../src/core/teacherBrain';
import type { AlertRequest } from '../src/core/alerts';
import type { ClassroomState, FileChange } from '../src/core/types';
import type { Snapshot } from '../src/core/review';
import type { LevelTable } from '../src/core/levels';
import type { ChatSession } from '../src/core/history';
import type {
  DictationSettings,
  DictationStatus,
  TranscribeResult,
  WhisperModelId,
} from '../src/core/dictation';
import type { Skill } from '../src/core/skills';
import type { BrowserAction, BrowserBounds, BrowserState, Selection } from '../src/core/browser';

/** Lo que devuelve cambiar de proyecto: la carpeta, el aula guardada y si el profesor se fue con él. */
export interface RepoChoice {
  path: string | null;
  error: string | null;
  state: unknown;
  teacherMoved: boolean;
  /** Se ha quedado allí el profesor nuevo que acabas de contratar. */
  hired?: boolean;
}

/** Los únicos canales de IPC entre la ventana y el proceso principal. */
export const IPC = {
  load: 'aula:cargar',
  save: 'aula:guardar',
  repoGet: 'repo:obtener',
  repoChoose: 'repo:elegir',
  repoClone: 'repo:clonar',
  githubAccount: 'github:cuenta',
  clis: 'clis:estado',
  aboutGet: 'acerca:obtener',
  languageSet: 'idioma:poner',
  legalOpen: 'acerca:licencia',
  agentStart: 'alumno:empezar',
  agentStop: 'alumno:parar',
  agentAnswer: 'alumno:responder',
  opinion: 'review:opinion',
  taskFiles: 'tarea:archivos',
  taskPatch: 'tarea:cambios',
  integrate: 'tarea:integrar',
  taskConfirm: 'tarea:confirmar',
  taskDiscard: 'tarea:descartar',
  taskRestore: 'tarea:volver',
  repoFiles: 'repo:archivos',
  fileOpen: 'archivo:abrir',
  fileRead: 'archivo:leer',
  fileWrite: 'archivo:guardar',
  editorsGet: 'editor:lista',
  editorSet: 'editor:elegir',
  levelsGet: 'niveles:obtener',
  levelsSet: 'niveles:guardar',
  teacherAsk: 'profesor:preguntar',
  teacherStop: 'profesor:parar',
  teacherConfigGet: 'profesor:config',
  teacherConfigSet: 'profesor:elegir',
  teacherModels: 'profesor:modelos',
  teacherTaken: 'profesor:ocupados',
  teacherMemoryGet: 'profesor:memoria',
  teacherMemorySet: 'profesor:recordar',
  teacherSkills: 'profesor:skills',
  principalGet: 'director:obtener',
  principalSet: 'director:guardar',
  dictationStart: 'dictado:empezar',
  dictationStatus: 'dictado:estado',
  dictationSave: 'dictado:guardar',
  dictationDownload: 'dictado:bajar',
  dictationCancel: 'dictado:cancelar',
  dictationRemove: 'dictado:borrar',
  dictationInstall: 'dictado:instalar',
  dictationMic: 'dictado:micro',
  dictationTranscribe: 'dictado:transcribir',
  dictationChanged: 'dictado:cambio',
  historyList: 'historial:lista',
  historyGet: 'historial:abrir',
  historySave: 'historial:guardar',
  classroomsList: 'aulas:lista',
  classroomOpen: 'aulas:abrir',
  vacationSet: 'aulas:vacaciones',
  teacherRetire: 'profesor:jubilar',
  terminalOpen: 'terminal:abrir',
  terminalInput: 'terminal:escribir',
  terminalResize: 'terminal:tamano',
  terminalClose: 'terminal:cerrar',
  limitsGet: 'limites:obtener',
  agentSnapshot: 'alumnos:estado',
  portsList: 'puertos:lista',
  portOpen: 'puertos:abrir',
  portStop: 'puertos:parar',
  cliVersions: 'clis:versiones',
  cliUpdate: 'clis:actualizar',
  sandboxSetup: 'clis:sandbox',
  awakeGet: 'despierto:obtener',
  awakeSet: 'despierto:elegir',
  prefsGet: 'preferencias:obtener',
  prefSet: 'preferencias:guardar',
  /** Del proceso principal a la ventana. */
  noticeClick: 'aviso:abrir',
  agentFeed: 'alumnos:lote',
  teacherActivity: 'profesor:actividad',
  limitsChanged: 'limites:cambio',
  clisChanged: 'clis:cambio',
  terminalData: 'terminal:salida',
  terminalExit: 'terminal:fin',
  awakeChanged: 'despierto:cambio',
  browserOpen: 'navegador:abrir',
  browserBounds: 'navegador:hueco',
  browserGo: 'navegador:ir',
  browserPick: 'navegador:elegir',
  browserCancelPick: 'navegador:no-elegir',
  browserOutside: 'navegador:fuera',
  browserClose: 'navegador:cerrar',
  browserState: 'navegador:estado',
} as const;

/**
 * El navegador de la app: ver tu proyecto en localhost y señalar en él lo
 * que quieres cambiar. La vista la pinta el proceso principal encima del
 * hueco que la ventana le deja.
 */
export interface BrowserBridge {
  /** Abre una dirección de tu ordenador («5173», «localhost:3000/ajustes»…). */
  open(url: string): Promise<{ ok: boolean; error: string | null }>;
  /** Dónde está su hueco en la ventana; null lo esconde. */
  setBounds(bounds: BrowserBounds | null): Promise<void>;
  go(action: BrowserAction): Promise<void>;
  /** Clic en un elemento o arrastre de una zona; null si cancelas (Escape). */
  pick(): Promise<Selection | null>;
  cancelPick(): Promise<void>;
  /** La página de ahora, en tu navegador de siempre. */
  openOutside(): Promise<void>;
  close(): Promise<void>;
  onState(listener: (state: BrowserState) => void): () => void;
}

/**
 * Lo que la ventana puede pedir al proceso principal. Todo lo que llega en
 * los dos sentidos se valida con Zod antes de usarlo.
 */
export interface DesktopBridge {
  loadClassroom(): Promise<unknown>;
  onNoticeClick(listener: (item: { repo: string; key: string }) => void): () => void;
  saveClassroom(state: ClassroomState, alerts?: AlertRequest): Promise<void>;
  /** Carpeta del repositorio donde trabajan los alumnos reales. */
  getRepo(): Promise<string | null>;
  /**
   * Abre el selector de carpetas. Al cambiar de proyecto guarda el aula
   * actual con el suyo y devuelve la del nuevo (o null si es la primera vez),
   * y si el profesor se ha ido con él.
   */
  chooseRepo(
    current?: ClassroomState,
    /** «nueva»: abre otra aula sin llevarse al profesor. Por defecto, lo traslada. */
    mode?: 'trasladar' | 'nueva',
    /** Con «nueva»: el profesor que acabas de contratar para ese proyecto. */
    hire?: TeacherConfig,
  ): Promise<RepoChoice>;
  /**
   * Clona un repositorio de GitHub (`dueño/nombre`, https o SSH) en la carpeta
   * que elijas y lo abre como proyecto, igual que chooseRepo.
   */
  cloneRepo(
    source: string,
    current?: ClassroomState,
    mode?: 'trasladar' | 'nueva',
    hire?: TeacherConfig,
  ): Promise<RepoChoice>;
  /** Tu cuenta de GitHub vía `gh` (sin guardar tokens) y tus repos, para elegir uno. */
  githubAccount(): Promise<unknown>;
  /** Las aulas con profesor (y la actual), para la barra lateral. */
  listClassrooms(): Promise<unknown>;
  /** Pasa a otra aula que ya tiene profesor, guardando la actual. */
  openClassroom(path: string, current: ClassroomState): Promise<RepoChoice>;
  /** Pone de vacaciones (o hace volver) el aula actual. */
  setVacation(on: boolean): Promise<void>;
  /** Jubila al profesor de esta aula, tras un diálogo que solo tu clic acepta. */
  retireTeacher(): Promise<boolean>;
  /**
   * La terminal del profesor: una shell real en el repositorio. Devuelve lo
   * que ya mostraba, para repintarla.
   */
  openTerminal(size: { cols: number; rows: number }): Promise<{ replay: string; cwd: string }>;
  writeTerminal(data: string): Promise<void>;
  resizeTerminal(cols: number, rows: number): Promise<void>;
  closeTerminal(): Promise<void>;
  onTerminalData(listener: (message: { data: string }) => void): () => void;
  onTerminalExit(listener: (message: object) => void): () => void;
  cliStatus(): Promise<CliStatus>;
  /** Cómo están los CLI tras fallar un alumno: llega antes que su resultado. */
  onClis(listener: (status: unknown) => void): () => void;
  /** La versión de la app (y la de Electron), para Ajustes > Acerca de. */
  about(): Promise<{ version: string; electron: string }>;
  /** Abre la licencia o los avisos de terceros que trae la app; false si no están. */
  openLegal(doc: 'license' | 'thirdParty' | 'chromium'): Promise<boolean>;
  startAgent(request: StartAgentRequest): Promise<void>;
  stopAgent(taskId: string): Promise<void>;
  /** Tu respuesta a un permiso en vivo (aprobar o denegar). */
  answerAgent(taskId: string, allow: boolean, instruction?: string): Promise<void>;
  opinion(
    project: string,
    id: string,
    sha: string,
    cancel: boolean,
  ): Promise<import('../src/core/types').Opinion | null>;
  taskFiles(
    project: string,
    id: string,
    sha: string,
    offset: number,
  ): Promise<{ files: import('../src/core/types').FileChange[]; total: number }>;
  taskPatch(
    taskId: string,
    options?: {
      project: string;
      sha: string;
      base: 'original' | 'current' | 'previous';
      index: number;
    },
  ): Promise<string>;
  /** Confirma en su rama y quita su carpeta. Dice el commit, la rama y tu rama actual. */
  integrate(
    repo: string,
    id: string,
    commit: string,
    operation: 'inspect' | 'merge' | 'push' | 'pr' | 'ci' | 'clean',
    /** El idioma de la ventana: en él va la descripción de la PR. */
    language: 'es' | 'en',
  ): Promise<{ status: string; text: string }>;
  confirmTask(
    taskId: string,
    message: string,
    project: string,
    sha: string | null,
  ): Promise<{
    ok: boolean;
    error: string | null;
    commit?: string | null;
    branch?: string;
    base?: string | null;
  }>;
  /** Borra la carpeta y la rama de una tarea real que descartas. */
  discardTask(
    taskId: string,
    branch: string,
    repo: string | null,
    mode: 'recover' | 'purge',
  ): Promise<{ ok: boolean; error: string | null }>;
  /**
   * Devuelve la carpeta de una tarea en revisión a un punto de control suyo.
   * Dice sus cambios de ahora y la foto de cómo estaba, si no la había.
   */
  restoreCheckpoint(
    taskId: string,
    branch: string,
    sha: string,
    project: string,
  ): Promise<
    { ok: true; changes: FileChange[]; saved: Snapshot | null } | { ok: false; error: string }
  >;
  /** Los archivos del repositorio elegido, relativos a su raíz, y cuáles tienes sin confirmar. */
  repoFiles(
    query?: string,
    offset?: number,
  ): Promise<{ files: string[]; total: number; changed?: string[] }>;
  /** Lee un archivo de texto (de tu copia o de la carpeta de una tarea) y cómo estaba en HEAD. */
  readFile(source: FileSource): Promise<FileReadResult>;
  /** Lo guarda, solo si en disco sigue igual que cuando se leyó. */
  writeFile(request: FileWriteRequest): Promise<FileWriteResult>;
  /**
   * Abre un archivo del repositorio con su programa, o lo enseña en el Finder.
   * Si es código y aún no has elegido editor, no abre nada y devuelve los
   * instalados para que elijas.
   */
  openFile(path: string): Promise<{ chooseEditor: string[] | null } | undefined>;
  /** El idioma de la ventana, para que los diálogos del sistema salgan en el mismo. */
  setLanguage(language: 'es' | 'en'): Promise<void>;
  /** Los editores de código instalados y el que elegiste (null si aún ninguno). */
  getEditors(): Promise<{ installed: string[]; chosen: string | null }>;
  /** Guarda tu editor; solo admite uno de los instalados. */
  setEditor(app: string): Promise<void>;
  /** Tu tabla de niveles: qué modelo y esfuerzo usa cada IA en cada nivel. */
  getLevels(): Promise<LevelTable>;
  /** La guarda; vale para todos los proyectos. */
  setLevels(table: LevelTable): Promise<void>;
  /** Un turno del profesor real: el CLI elegido lee el repositorio y contesta con la ficha. */
  askTeacher(request: {
    config: TeacherConfig;
    prompt: string;
    sessionId: string | null;
  }): Promise<TeacherResult>;
  stopTeacher(): Promise<void>;
  /** El profesor contratado: animal, IA, modelo y esfuerzo (se guarda entre sesiones). */
  /** El profesor de este proyecto. null: todavía no has contratado ninguno. */
  getTeacherConfig(): Promise<TeacherConfig | null>;
  setTeacherConfig(config: TeacherConfig): Promise<void>;
  /** Los modelos de cada IA, como los conoce su CLI. */
  teacherModels(): Promise<TeacherModels>;
  /** Los animales que ya son profesor de otro proyecto. */
  teachersTaken(): Promise<string[]>;
  /** La memoria del profesor de este proyecto y la general. */
  getTeacherMemory(): Promise<TeacherMemory>;
  setTeacherMemory(memory: TeacherMemory): Promise<void>;
  /** Las skills del proyecto (solo nombre, resumen y ruta) que ve el profesor. */
  teacherSkills(): Promise<Skill[]>;
  /** Cómo te llama la app al saludarte («director …»). Vacío: sin nombre. */
  getPrincipal(): Promise<string>;
  setPrincipal(name: string): Promise<void>;
  /**
   * Empieza el dictado del sistema en la caja de texto con el foco (el de
   * macOS, en tu Mac y sin enviar tu voz a la app). false: aquí no hay.
   */
  startDictation(): Promise<boolean>;
  /** Qué dictado hay: motor elegido, whisper.cpp, modelos bajados, descarga en curso. */
  dictationStatus(): Promise<DictationStatus>;
  saveDictation(settings: DictationSettings): Promise<DictationStatus>;
  /** Baja un modelo de Whisper (una vez). El progreso llega por onDictation. */
  downloadWhisperModel(model: WhisperModelId): Promise<DictationStatus>;
  cancelWhisperDownload(): Promise<void>;
  removeWhisperModel(model: WhisperModelId): Promise<DictationStatus>;
  /** `brew install whisper-cpp`. Termina en segundo plano; avisa por onDictation. */
  installWhisper(): Promise<DictationStatus>;
  /** Pide a macOS permiso para el micro (la primera vez sale su ventana). */
  microphoneAccess(): Promise<boolean>;
  /** Transcribe en tu Mac un WAV de 16 kHz mono grabado por la ventana. */
  transcribe(wav: Uint8Array): Promise<TranscribeResult>;
  onDictation(listener: (status: DictationStatus) => void): () => void;
  /** Las conversaciones guardadas de este proyecto, la más reciente primero. */
  listConversations(): Promise<unknown>;
  /** Una conversación guardada, con sus mensajes (null si ya no está). */
  getConversation(id: string): Promise<unknown>;
  /** Guarda la conversación actual en el proyecto de ahora. */
  saveConversation(session: ChatSession): Promise<void>;
  /**
   * Tus límites de 5 horas y semanales de cada IA, según lo que sus CLI ya
   * guardan en tu ordenador. Leerlos no llama a ningún modelo.
   */
  getLimits(): Promise<unknown>;
  onLimits(listener: (snapshot: unknown) => void): () => void;
  /** Los puertos que escuchan los programas de los alumnos y de tu terminal. */
  listPorts(): Promise<OpenPort[]>;
  /** Abre http://localhost:puerto en tu navegador. */
  openPort(port: number): Promise<void>;
  /** Para el programa que escucha en ese puerto, si es de un alumno o de tu terminal. */
  stopPort(pid: number): Promise<{ ok: boolean; error: string | null }>;
  /** La versión instalada y la última publicada de cada CLI (mira en npm). */
  cliVersions(): Promise<Record<RealProvider, CliVersions>>;
  /** Actualiza un CLI. Se niega con alumnos trabajando. */
  updateCli(provider: RealProvider): Promise<CliUpdateResult>;
  /** En Windows: prepara el sandbox de Codex (pide permiso de administrador). */
  setupSandbox(): Promise<SandboxSetup>;
  /** El botón de la taza: Mac y pantalla despiertos hasta volver a pulsarlo. */
  getAwake(): Promise<AwakeState>;
  setAwake(on: boolean): Promise<AwakeState>;
  /** Preferencias guardadas en SQLite (src/core/prefs.ts). */
  getPrefs(): Promise<Record<string, string>>;
  /** null la borra. */
  setPref(key: string, value: string | null): Promise<void>;
  onAwake(listener: (state: AwakeState) => void): () => void;
  onTeacherActivity(listener: (activity: TeacherActivity) => void): () => void;
  /**
   * Al (re)cargar la ventana: qué tareas siguen con su CLI en marcha y lo último
   * que contó cada alumno, numerado, para ponerse al día sin duplicar nada.
   */
  agentSnapshot(): Promise<FeedSnapshot>;
  /** Lo que cuentan los alumnos (eventos, fin de turno, permisos), numerado y en lotes. */
  onAgentFeed(listener: (batch: FeedBatch) => void): () => void;
  browser: BrowserBridge;
}
