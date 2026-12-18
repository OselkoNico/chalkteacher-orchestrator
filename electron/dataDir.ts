import path from 'node:path';

/**
 * Carpeta de datos (userData) de cada forma de abrir la app. La instalada
 * (el .dmg) guarda sus aulas en «Chalkteacher»; la de desarrollo
 * (`npm run app`) sigue en la carpeta de siempre, para que probar cambios
 * nunca toque los datos de la app que usas de verdad. Las dos pueden estar
 * abiertas a la vez: cada carpeta tiene su propio candado de instancia.
 */
export const DATA_FOLDERS = {
  installed: 'Chalkteacher',
  dev: 'chalkteacher-orchestrator',
} as const;

export function dataFolder(appData: string, isPackaged: boolean): string {
  return path.join(appData, isPackaged ? DATA_FOLDERS.installed : DATA_FOLDERS.dev);
}
