import { isPrefKey } from './core/prefs';
import { desktopBridge } from './desktop';

/**
 * Copia en memoria de las preferencias guardadas en SQLite (src/core/prefs.ts).
 * Se carga una vez antes de pintar la ventana, así que leerla es síncrono; al
 * cambiar una, se escribe aquí y en la app a la vez.
 */
const cache = new Map<string, string>();

export async function loadPrefs(): Promise<void> {
  const bridge = desktopBridge();
  if (!bridge) return;
  for (const [key, value] of Object.entries(await bridge.getPrefs())) cache.set(key, value);
  // Las que guardó una versión anterior en el navegador pasan a SQLite una vez.
  for (const key of Object.keys(localStorage)) {
    if (!isPrefKey(key)) continue;
    const value = localStorage.getItem(key);
    if (value !== null && !cache.has(key)) setPref(key, value);
    localStorage.removeItem(key);
  }
}

export function pref(key: string): string | null {
  return cache.get(key) ?? null;
}

export function setPref(key: string, value: string | null): void {
  if (value === null) cache.delete(key);
  else cache.set(key, value);
  void desktopBridge()
    ?.setPref(key, value)
    .catch((error: unknown) => console.error(error));
}

/** La misma forma que localStorage, para quien lee varias (src/core/quiet.ts). */
export const prefStore = {
  getItem: pref,
  setItem: (key: string, value: string) => setPref(key, value),
  removeItem: (key: string) => setPref(key, null),
};
