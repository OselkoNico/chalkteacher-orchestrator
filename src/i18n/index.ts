import { es } from './es';

/**
 * Los textos de la interfaz. Hoy solo hay castellano (`es.ts`). Para añadir
 * otro idioma basta con copiar `es.ts` (por ejemplo a `en.ts`), traducir sus
 * textos con el tipo `Strings`, que obliga a no dejarse ninguno, y elegir aquí
 * cuál se usa.
 */
export const t: Strings = es;

export type Strings = typeof es;
