import { readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { stringsFor, type Language, type Strings } from '../src/i18n';

/**
 * El idioma del proceso principal. Lo elige la ventana (Ajustes) y lo dice al
 * abrirse. Se guarda en un archivo suelto, fuera de la pizarra, porque hace
 * falta antes de que haya ventana y también si la pizarra no se puede leer.
 */
export const LanguageSchema = z.enum(['es', 'en']);

let current: Language = 'es';

/** Los textos del proceso principal. Se piden al usarlos: el idioma puede cambiar. */
export function texts(): Strings['system'] {
  return stringsFor(current).system;
}

/** Los avisos en directo y las peticiones de permiso de los alumnos. */
export const liveTexts = (): Strings['live'] => stringsFor(current).live;
export const askTexts = (): Strings['asks'] => stringsFor(current).asks;

export const currentLanguage = (): Language => current;

/** El nombre de un animal en el idioma de ahora. */
export function animalText(id: string): string {
  const animals: Record<string, string> = stringsFor(current).animals;
  return animals[id] ?? id;
}

/** Recupera el idioma de la última vez; castellano si no hay ninguno. */
export function loadLanguage(file: string): void {
  try {
    current = LanguageSchema.parse(readFileSync(file, 'utf8').trim());
  } catch {
    current = 'es';
  }
}

/** Cambia el idioma y, con `file`, lo recuerda para el próximo arranque. */
export function setLanguage(next: Language, file?: string): void {
  if (next === current) return;
  current = next;
  if (!file) return;
  try {
    writeFileSync(file, next);
  } catch (error) {
    // Sin poder guardarlo, vale hasta cerrar la app.
    console.warn('No se pudo guardar el idioma', error);
  }
}
