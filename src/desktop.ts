import type { DesktopBridge } from '../electron/ipc';

/**
 * Puente con la app de escritorio (electron/preload.ts). Fuera de ella no existe
 * y la ventana solo explica cómo abrir la app. Las pruebas de navegador ponen
 * uno de mentira (e2e/fixtures/bridge.ts).
 */
declare global {
  interface Window {
    chalk?: DesktopBridge;
  }
}

export function desktopBridge(): DesktopBridge | undefined {
  return window.chalk;
}
