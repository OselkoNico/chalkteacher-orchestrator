import { Menu } from 'electron';

/**
 * El dictado por voz usa el de macOS: el mismo que sale al pulsar dos veces
 * la tecla de función. Funciona en tu Mac (con el dictado en el dispositivo,
 * tu voz no sale del ordenador) y escribe en la caja de texto con el foco.
 * Chalkteacher no graba ni recibe audio. En otros sistemas no hay.
 */
export function canDictate(platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'darwin';
}

export function startDictation(): boolean {
  if (!canDictate()) return false;
  // La misma acción que «Edición › Empezar dictado» de cualquier app del Mac.
  Menu.sendActionToFirstResponder('startDictation:');
  return true;
}
