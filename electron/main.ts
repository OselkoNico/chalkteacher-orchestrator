import {
  app,
  BrowserWindow,
  ipcMain,
  net,
  protocol,
  session,
  type IpcMainInvokeEvent,
} from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ClassroomStateSchema } from '../src/core/types';
import { IPC } from './ipc';
import { openStore, type ClassroomStore } from './store';

/**
 * Proceso principal de Chalkteacher. Medidas de seguridad, siguiendo la guía
 * de Electron: la ventana va con sandbox y aislamiento de contexto, sin Node;
 * la interfaz se sirve por un protocolo propio (app://aula) y no por file://;
 * no se abren ventanas nuevas ni se navega fuera; no se conceden permisos;
 * y el IPC solo acepta dos canales, con todo lo que llega validado con Zod.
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

function registerIpc(classroom: ClassroomStore): void {
  ipcMain.handle(IPC.load, (event) => {
    if (!fromOurPage(event)) throw new Error('Origen no permitido');
    return classroom.load();
  });
  ipcMain.handle(IPC.save, (event, input: unknown) => {
    if (!fromOurPage(event)) throw new Error('Origen no permitido');
    const parsed = ClassroomStateSchema.safeParse(input);
    if (!parsed.success) throw new Error('Estado del aula no válido');
    classroom.save(parsed.data);
  });
}

function lockDown(): void {
  // Ningún permiso (cámara, micrófono, notificaciones…) por ahora.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) =>
    callback(false),
  );
  session.defaultSession.setPermissionCheckHandler(() => false);

  app.on('web-contents-created', (_event, contents) => {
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

  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) void window.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  else void window.loadURL(`${APP_ORIGIN}/index.html`);
}

// Una sola instancia: abrirla otra vez trae la ventana que ya hay.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });

  void app.whenReady().then(() => {
    lockDown();
    serveRenderer();
    store = openStore(path.join(app.getPath('userData'), 'chalkteacher.db'));
    registerIpc(store);
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('will-quit', () => {
    store?.close();
    store = null;
  });
}
