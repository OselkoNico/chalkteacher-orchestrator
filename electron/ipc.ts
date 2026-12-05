import type { ClassroomState } from '../src/core/types';

/** Los únicos canales de IPC entre la ventana y el proceso principal. */
export const IPC = {
  load: 'aula:cargar',
  save: 'aula:guardar',
} as const;

/**
 * Lo que la ventana puede pedir al proceso principal. Lo que devuelve
 * `loadClassroom` se valida en la ventana antes de usarlo.
 */
export interface DesktopBridge {
  loadClassroom(): Promise<unknown>;
  saveClassroom(state: ClassroomState): Promise<void>;
}
