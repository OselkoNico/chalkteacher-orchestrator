import { en } from './en';
import { es } from './es';

/**
 * Los textos de la interfaz, en el idioma que elegiste en Ajustes de la
 * escuela. Para añadir otro idioma: copia `es.ts`, tradúcelo (el tipo
 * `Strings` obliga a no dejarse ningún texto) y súmalo a `LANGUAGES` y a
 * `STRINGS`.
 */
export type Strings = typeof es;

export type Language = 'es' | 'en';

/** Los idiomas que se pueden elegir, cada uno con su nombre en su idioma. */
export const LANGUAGES: { id: Language; name: string }[] = [
  { id: 'es', name: 'Español' },
  { id: 'en', name: 'English' },
];

const STRINGS: Record<Language, Strings> = { es, en };
const STORAGE_KEY = 'chalk:idioma';

/** Los textos en un idioma concreto: el proceso principal no sabe cuál usa la ventana. */
export const stringsFor = (id: Language): Strings => STRINGS[id];

/** El idioma guardado en este equipo; castellano si no hay ninguno. */
function savedLanguage(): Language {
  try {
    // En el proceso principal de Electron no hay localStorage: castellano.
    const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
    return LANGUAGES.some((l) => l.id === saved) ? (saved as Language) : 'es';
  } catch {
    return 'es';
  }
}

/** El idioma con el que se ha abierto la ventana. */
export const language: Language = savedLanguage();

export const t: Strings = STRINGS[language];

/**
 * Guarda el idioma y recarga la ventana. Los textos se leen una sola vez al
 * abrirla, así que recargar es lo que hace que salgan todos en el nuevo.
 */
export function changeLanguage(next: Language): void {
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    return;
  }
  location.reload();
}
