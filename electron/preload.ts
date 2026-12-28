import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC, type DesktopBridge } from './ipc';

/**
 * Lo único que la ventana puede pedir al proceso principal. No se expone
 * ipcRenderer ni nada de Node: solo estas funciones. Las suscripciones
 * entregan solo el mensaje, nunca el evento de Electron.
 */
function subscribe<T>(channel: string, listener: (message: T) => void): () => void {
  // La ventana valida cada mensaje con Zod antes de usarlo.
  const handler = (_event: IpcRendererEvent, message: unknown) => listener(message as T);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const bridge: DesktopBridge = {
  loadClassroom: () => ipcRenderer.invoke(IPC.load),
  onNoticeClick: (listener) => subscribe(IPC.noticeClick, listener),
  saveClassroom: (state, alerts) => ipcRenderer.invoke(IPC.save, state, alerts),
  getRepo: () => ipcRenderer.invoke(IPC.repoGet),
  chooseRepo: (current, mode, hire) => ipcRenderer.invoke(IPC.repoChoose, current, mode, hire),
  cloneRepo: (source, current, mode, hire) =>
    ipcRenderer.invoke(IPC.repoClone, source, current, mode, hire),
  githubAccount: () => ipcRenderer.invoke(IPC.githubAccount),
  listClassrooms: () => ipcRenderer.invoke(IPC.classroomsList),
  openClassroom: (path, current) => ipcRenderer.invoke(IPC.classroomOpen, path, current),
  setVacation: (on) => ipcRenderer.invoke(IPC.vacationSet, on),
  retireTeacher: () => ipcRenderer.invoke(IPC.teacherRetire),
  openTerminal: (size) => ipcRenderer.invoke(IPC.terminalOpen, size),
  writeTerminal: (data) => ipcRenderer.invoke(IPC.terminalInput, data),
  resizeTerminal: (cols, rows) => ipcRenderer.invoke(IPC.terminalResize, cols, rows),
  closeTerminal: () => ipcRenderer.invoke(IPC.terminalClose),
  onTerminalData: (listener) => subscribe(IPC.terminalData, listener),
  onTerminalExit: (listener) => subscribe(IPC.terminalExit, listener),
  cliStatus: () => ipcRenderer.invoke(IPC.clis),
  onClis: (listener) => subscribe(IPC.clisChanged, listener),
  about: () => ipcRenderer.invoke(IPC.aboutGet),
  openLegal: (doc) => ipcRenderer.invoke(IPC.legalOpen, doc),
  startAgent: (request) => ipcRenderer.invoke(IPC.agentStart, request),
  stopAgent: (taskId) => ipcRenderer.invoke(IPC.agentStop, taskId),
  answerAgent: (taskId, allow, instruction) =>
    ipcRenderer.invoke(IPC.agentAnswer, taskId, allow, instruction),
  opinion: (...args) => ipcRenderer.invoke(IPC.opinion, ...args),
  taskFiles: (...args) => ipcRenderer.invoke(IPC.taskFiles, ...args),
  taskPatch: (...args) => ipcRenderer.invoke(IPC.taskPatch, ...args),
  integrate: (...args) => ipcRenderer.invoke(IPC.integrate, ...args),
  confirmTask: (...args) => ipcRenderer.invoke(IPC.taskConfirm, ...args),
  discardTask: (...args) => ipcRenderer.invoke(IPC.taskDiscard, ...args),
  restoreCheckpoint: (...args) => ipcRenderer.invoke(IPC.taskRestore, ...args),
  repoFiles: (...args) => ipcRenderer.invoke(IPC.repoFiles, ...args),
  openFile: (path) => ipcRenderer.invoke(IPC.fileOpen, path),
  setLanguage: (language) => ipcRenderer.invoke(IPC.languageSet, language),
  getEditors: () => ipcRenderer.invoke(IPC.editorsGet),
  setEditor: (app) => ipcRenderer.invoke(IPC.editorSet, app),
  getLevels: () => ipcRenderer.invoke(IPC.levelsGet),
  setLevels: (table) => ipcRenderer.invoke(IPC.levelsSet, table),
  readFile: (source) => ipcRenderer.invoke(IPC.fileRead, source),
  writeFile: (request) => ipcRenderer.invoke(IPC.fileWrite, request),
  askTeacher: (request) => ipcRenderer.invoke(IPC.teacherAsk, request),
  stopTeacher: () => ipcRenderer.invoke(IPC.teacherStop),
  getTeacherConfig: () => ipcRenderer.invoke(IPC.teacherConfigGet),
  setTeacherConfig: (config) => ipcRenderer.invoke(IPC.teacherConfigSet, config),
  teacherModels: () => ipcRenderer.invoke(IPC.teacherModels),
  teachersTaken: () => ipcRenderer.invoke(IPC.teacherTaken),
  getTeacherMemory: () => ipcRenderer.invoke(IPC.teacherMemoryGet),
  setTeacherMemory: (memory) => ipcRenderer.invoke(IPC.teacherMemorySet, memory),
  teacherSkills: () => ipcRenderer.invoke(IPC.teacherSkills),
  getPrincipal: () => ipcRenderer.invoke(IPC.principalGet),
  setPrincipal: (name) => ipcRenderer.invoke(IPC.principalSet, name),
  startDictation: () => ipcRenderer.invoke(IPC.dictationStart),
  dictationStatus: () => ipcRenderer.invoke(IPC.dictationStatus),
  saveDictation: (settings) => ipcRenderer.invoke(IPC.dictationSave, settings),
  downloadWhisperModel: (model) => ipcRenderer.invoke(IPC.dictationDownload, model),
  cancelWhisperDownload: () => ipcRenderer.invoke(IPC.dictationCancel),
  removeWhisperModel: (model) => ipcRenderer.invoke(IPC.dictationRemove, model),
  installWhisper: () => ipcRenderer.invoke(IPC.dictationInstall),
  microphoneAccess: () => ipcRenderer.invoke(IPC.dictationMic),
  transcribe: (wav) => ipcRenderer.invoke(IPC.dictationTranscribe, wav),
  onDictation: (listener) => subscribe(IPC.dictationChanged, listener),
  listConversations: () => ipcRenderer.invoke(IPC.historyList),
  getConversation: (id) => ipcRenderer.invoke(IPC.historyGet, id),
  saveConversation: (session) => ipcRenderer.invoke(IPC.historySave, session),
  getLimits: () => ipcRenderer.invoke(IPC.limitsGet),
  onLimits: (listener) => subscribe(IPC.limitsChanged, listener),
  listPorts: () => ipcRenderer.invoke(IPC.portsList),
  openPort: (port) => ipcRenderer.invoke(IPC.portOpen, port),
  stopPort: (pid) => ipcRenderer.invoke(IPC.portStop, pid),
  cliVersions: () => ipcRenderer.invoke(IPC.cliVersions),
  setupSandbox: () => ipcRenderer.invoke(IPC.sandboxSetup),
  updateCli: (provider) => ipcRenderer.invoke(IPC.cliUpdate, provider),
  getAwake: () => ipcRenderer.invoke(IPC.awakeGet),
  setAwake: (on) => ipcRenderer.invoke(IPC.awakeSet, on),
  getPrefs: () => ipcRenderer.invoke(IPC.prefsGet),
  setPref: (key, value) => ipcRenderer.invoke(IPC.prefSet, key, value),
  onAwake: (listener) => subscribe(IPC.awakeChanged, listener),
  onTeacherActivity: (listener) => subscribe(IPC.teacherActivity, listener),
  agentSnapshot: () => ipcRenderer.invoke(IPC.agentSnapshot),
  onAgentFeed: (listener) => subscribe(IPC.agentFeed, listener),
  browser: {
    open: (url) => ipcRenderer.invoke(IPC.browserOpen, url),
    setBounds: (bounds) => ipcRenderer.invoke(IPC.browserBounds, bounds),
    go: (action) => ipcRenderer.invoke(IPC.browserGo, action),
    pick: () => ipcRenderer.invoke(IPC.browserPick),
    cancelPick: () => ipcRenderer.invoke(IPC.browserCancelPick),
    openOutside: () => ipcRenderer.invoke(IPC.browserOutside),
    close: () => ipcRenderer.invoke(IPC.browserClose),
    onState: (listener) => subscribe(IPC.browserState, listener),
  },
};

contextBridge.exposeInMainWorld('chalk', bridge);
