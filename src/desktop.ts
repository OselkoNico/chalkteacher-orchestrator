import type { DesktopBridge } from '../electron/ipc';

/**
 * Puente con la app de escritorio. En el navegador no existe y la maqueta
 * funciona igual, sin guardar nada.
 */
declare global {
  interface Window {
    chalk?: DesktopBridge;
  }
}

export function desktopBridge(): DesktopBridge | undefined {
  return window.chalk;
}
