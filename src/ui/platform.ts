/** Si la ventana corre en un Mac. Lo dice el navegador: vale también en la web. */
export function isMac(userAgent: string = navigator.userAgent): boolean {
  return /Mac/.test(userAgent);
}

/** Un atajo como se escribe en este sistema: «⌘ K» en el Mac, «Ctrl+K» en los demás. */
export function shortcut(key: string, mac = isMac()): string {
  return mac ? `⌘ ${key.toUpperCase()}` : `Ctrl+${key.toUpperCase()}`;
}
