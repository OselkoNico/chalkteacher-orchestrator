import {
  session,
  shell,
  WebContentsView,
  type BrowserWindow,
  type Session,
  type WebContents,
} from 'electron';
import {
  BrowserBoundsSchema,
  captureRect,
  isLocalUrl,
  normalizeUrl,
  PickedSchema,
  type BrowserAction,
  type BrowserBounds,
  type BrowserState,
  type Selection,
} from '../src/core/browser';
import { CANCEL_PICKER_SCRIPT, PICKER_SCRIPT, PICKER_WORLD } from './picker';

/**
 * El navegador de la app: una WebContentsView encima del hueco que deja la
 * ventana. Solo abre direcciones de tu ordenador (localhost): es para ver tu
 * proyecto mientras lo desarrollas y señalar qué cambiar.
 *
 * Va aparte de la ventana de la app: sin preload ni Node, en sandbox, con su
 * propia sesión en memoria (no guarda cookies en disco y no comparte nada con
 * la app), sin permisos (cámara, micrófono…), sin descargas ni ventanas
 * nuevas. Cualquier navegación fuera de tu ordenador se corta en la petición.
 */
export const BROWSER_PARTITION = 'chalk-navegador';

/** Ancho máximo de la miniatura que ve la ventana. */
const THUMB_WIDTH = 480;

let browserSession: Session | null = null;

/** La sesión del navegador, con sus candados puestos una sola vez. */
function getSession(): Session {
  if (browserSession) return browserSession;
  const s = session.fromPartition(BROWSER_PARTITION, { cache: false });
  s.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  s.setPermissionCheckHandler(() => false);
  s.on('will-download', (event) => event.preventDefault());
  // La página principal solo puede ser de tu ordenador, también tras una redirección.
  s.webRequest.onBeforeRequest((details, callback) => {
    const blocked = details.resourceType === 'mainFrame' && !isLocalUrl(details.url);
    callback({ cancel: blocked });
  });
  browserSession = s;
  return s;
}

/** ¿Son las del navegador de la app? Esas siguen sus propias reglas, no las de la ventana. */
export function isBrowserContents(contents: WebContents): boolean {
  return browserSession !== null && contents.session === browserSession;
}

/** Las reglas de navegación del navegador: se ponen al crearse sus WebContents. */
export function guardBrowserContents(
  contents: WebContents,
  onBlocked: (url: string) => void,
): void {
  contents.setWindowOpenHandler(({ url }) => {
    // Un enlace que abre otra pestaña, si es local, se abre en la misma vista.
    if (isLocalUrl(url)) void contents.loadURL(url);
    else onBlocked(url);
    return { action: 'deny' };
  });
  const guard = (event: { preventDefault(): void }, url: string) => {
    if (isLocalUrl(url)) return;
    event.preventDefault();
    onBlocked(url);
  };
  contents.on('will-navigate', (event) => guard(event, event.url));
  contents.on('will-redirect', (event) => guard(event, event.url));
  contents.on('will-attach-webview', (event) => event.preventDefault());
}

export interface BuiltInBrowser {
  open(input: string): Promise<{ ok: boolean; error: string | null }>;
  setBounds(bounds: BrowserBounds | null): void;
  go(action: BrowserAction): void;
  /** Deja que señales algo en la página; null si cancelas o la página cambia. */
  pick(): Promise<Selection | null>;
  cancelPick(): void;
  /** Abre la página de ahora en tu navegador de siempre. */
  openOutside(): Promise<void>;
  close(): void;
}

export function createBrowser(deps: {
  window: () => BrowserWindow | null;
  onState: (state: BrowserState) => void;
  words: { notLocal: string; failed: (reason: string) => string };
}): BuiltInBrowser {
  let view: WebContentsView | null = null;
  /** La ventana que la lleva dentro. */
  let owner: BrowserWindow | null = null;
  let error: string | null = null;
  let pending: ((value: null) => void) | null = null;

  const state = (): BrowserState => {
    const wc = view?.webContents;
    return {
      url: wc?.getURL() ?? '',
      title: (wc?.getTitle() ?? '').slice(0, 300),
      loading: wc?.isLoading() ?? false,
      canGoBack: wc?.navigationHistory.canGoBack() ?? false,
      canGoForward: wc?.navigationHistory.canGoForward() ?? false,
      error,
    };
  };
  const emit = () => deps.onState(state());

  function ensureView(): WebContentsView {
    if (view && !view.webContents.isDestroyed()) return view;
    const created = new WebContentsView({
      webPreferences: {
        session: getSession(),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        spellcheck: false,
        navigateOnDragDrop: false,
      },
    });
    created.setBackgroundColor('#ffffff');
    created.setVisible(false);
    const wc = created.webContents;
    guardBrowserContents(wc, () => {
      error = deps.words.notLocal;
      emit();
    });
    for (const event of [
      'did-start-loading',
      'did-stop-loading',
      'did-navigate',
      'did-navigate-in-page',
      'page-title-updated',
    ] as const) {
      wc.on(event as 'did-start-loading', () => {
        if (event === 'did-start-loading') error = null;
        emit();
      });
    }
    wc.on('did-start-navigation', (details) => {
      // Si la página cambia mientras eliges, lo elegido ya no vale.
      if (details.isMainFrame && !details.isSameDocument) settlePick();
    });
    wc.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
      // -3: cancelada (otra navegación la sustituye), no es un fallo.
      if (!isMainFrame || code === -3) return;
      error = deps.words.failed(description || String(code));
      emit();
    });
    wc.on('render-process-gone', () => {
      error = deps.words.failed('crash');
      settlePick();
      emit();
    });
    owner = deps.window();
    owner?.contentView.addChildView(created);
    view = created;
    return created;
  }

  function settlePick() {
    const resolve = pending;
    pending = null;
    resolve?.(null);
  }

  return {
    async open(input) {
      const url = normalizeUrl(input);
      if (!url) {
        error = deps.words.notLocal;
        emit();
        return { ok: false, error };
      }
      const v = ensureView();
      error = null;
      try {
        await v.webContents.loadURL(url);
        emit();
        return { ok: true, error: null };
      } catch (reason) {
        // did-fail-load ya ha puesto el error (servidor apagado, etc.).
        error ??= deps.words.failed(String(reason).slice(0, 200));
        emit();
        return { ok: false, error };
      }
    },

    setBounds(input) {
      if (!view || view.webContents.isDestroyed()) return;
      const bounds = input === null ? null : BrowserBoundsSchema.parse(input);
      if (!bounds || bounds.width < 2 || bounds.height < 2) {
        view.setVisible(false);
        return;
      }
      view.setBounds(bounds);
      view.setVisible(true);
    },

    go(action) {
      const wc = view?.webContents;
      if (!wc || wc.isDestroyed()) return;
      if (action === 'atras' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
      if (action === 'adelante' && wc.navigationHistory.canGoForward())
        wc.navigationHistory.goForward();
      if (action === 'recargar') wc.reload();
      if (action === 'parar') wc.stop();
    },

    async pick() {
      const v = view;
      if (!v || v.webContents.isDestroyed() || !isLocalUrl(v.webContents.getURL())) return null;
      settlePick();
      v.webContents.focus();
      const cancelled = new Promise<null>((resolve) => (pending = resolve));
      const raw: unknown = await Promise.race([
        v.webContents
          .executeJavaScriptInIsolatedWorld(PICKER_WORLD, [{ code: PICKER_SCRIPT }], true)
          .catch(() => null),
        cancelled,
      ]);
      pending = null;
      if (raw === null || v.webContents.isDestroyed()) return null;
      const picked = PickedSchema.safeParse(raw);
      if (!picked.success) return null;
      let image: string | null = null;
      const rect = captureRect(picked.data);
      if (rect) {
        try {
          // Una vuelta de pintado para que la captura no salga con el recuadro.
          await new Promise((resolve) => setTimeout(resolve, 50));
          const shot = await v.webContents.capturePage(rect);
          const size = shot.getSize();
          const thumb = size.width > THUMB_WIDTH ? shot.resize({ width: THUMB_WIDTH }) : shot;
          image = thumb.isEmpty() ? null : thumb.toDataURL();
        } catch {
          image = null;
        }
      }
      return { ...picked.data, image };
    },

    cancelPick() {
      settlePick();
      const wc = view?.webContents;
      if (wc && !wc.isDestroyed()) {
        void wc
          .executeJavaScriptInIsolatedWorld(PICKER_WORLD, [{ code: CANCEL_PICKER_SCRIPT }])
          .catch(() => undefined);
      }
    },

    async openOutside() {
      const url = view?.webContents.getURL();
      // Solo la página local de ahora: nunca una dirección que llegue de la ventana.
      if (url && isLocalUrl(url)) await shell.openExternal(url);
    },

    close() {
      settlePick();
      if (!view) return;
      if (owner && !owner.isDestroyed()) owner.contentView.removeChildView(view);
      if (!view.webContents.isDestroyed()) view.webContents.close();
      view = null;
      owner = null;
      error = null;
    },
  };
}
