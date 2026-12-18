import { z } from 'zod';

/**
 * Preferencias que se guardan en SQLite con el resto del aula, no en el
 * navegador: plantillas, avisos, atajos, presupuestos, identidad del aula,
 * revisiones marcadas e integraciones. Lo que solo es cómo se ve la ventana
 * (anchos, idioma, tema, escala) sigue en localStorage, que se lee al instante.
 */
export const PREF_PREFIXES = [
  'templates:',
  'notify:',
  'quiet:',
  'shortcut:',
  'budget:',
  'visit:',
  'room:',
  'accent:',
  'review:',
  'integration:',
] as const;

export const PrefKeySchema = z
  .string()
  .max(1200)
  .refine((key) => PREF_PREFIXES.some((prefix) => key.startsWith(prefix)), 'Preferencia no válida');

/** Una plantilla larga cabe de sobra; nada de volcar archivos aquí. */
export const PrefValueSchema = z.string().max(200_000).nullable();

export const isPrefKey = (key: string) => PrefKeySchema.safeParse(key).success;
