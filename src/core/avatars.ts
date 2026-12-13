import { t } from '../i18n';

/**
 * Los animales de los alumnos, con su retrato (src/assets/avatares/<ia>/<id>.webp).
 * Cada IA tiene su catálogo: un alumno de Claude sale del de Claude y uno de
 * Codex, del de Codex. Una IA sin catálogo propio coge cualquiera libre.
 */
export const STUDENT_CATALOG = {
  claude: [
    { id: 'zorro', name: 'Zorro' },
    { id: 'ajolote', name: 'Ajolote' },
    { id: 'ardilla', name: 'Ardilla' },
    { id: 'conejo', name: 'Conejo' },
    { id: 'koala', name: 'Koala' },
    { id: 'nutria', name: 'Nutria' },
    { id: 'panda', name: 'Panda' },
    { id: 'pinguino', name: 'Pingüino' },
    { id: 'rana', name: 'Rana' },
    { id: 'tortuga', name: 'Tortuga' },
  ],
  codex: [
    { id: 'capibara', name: 'Capibara' },
    { id: 'mapache', name: 'Mapache' },
    { id: 'camaleon', name: 'Camaleón' },
    { id: 'castor', name: 'Castor' },
    { id: 'ciervo', name: 'Ciervo' },
    { id: 'foca', name: 'Foca' },
    { id: 'gato', name: 'Gato' },
    { id: 'lemur', name: 'Lémur' },
    { id: 'panda-rojo', name: 'Panda rojo' },
    { id: 'suricata', name: 'Suricata' },
  ],
} as const satisfies Record<string, readonly { id: string; name: string }[]>;

export type StudentAnimal = { id: string; name: string };

const ALL: readonly StudentAnimal[] = [...STUDENT_CATALOG.claude, ...STUDENT_CATALOG.codex];

/** El catálogo de una IA; las que no tienen uno propio usan el de todas. */
export function studentCatalog(providerId: string): readonly StudentAnimal[] {
  return providerId in STUDENT_CATALOG
    ? STUDENT_CATALOG[providerId as keyof typeof STUDENT_CATALOG]
    : ALL;
}

/** Las aulas guardadas antes de los retratos tenían emojis: se traducen a su retrato. */
const LEGACY: Record<string, string> = {
  '🦊': 'zorro',
  '🐢': 'tortuga',
  '🐧': 'pinguino',
  '🐨': 'koala',
  '🐼': 'panda',
  '🐸': 'rana',
};

/** El nombre de un animal en el idioma elegido; si no está traducido, el de reserva. */
export function animalLabel(id: string, fallback: string = id): string {
  return (t.animals as Record<string, string | undefined>)[id] ?? fallback;
}

/** El nombre de un alumno en el idioma elegido: sale de su animal, no del nombre guardado. */
export function studentName(agent: { animal: string; name: string }): string {
  return animalLabel(agent.animal, agent.name);
}

export function legacyAnimal(value: string): string {
  return LEGACY[value] ?? value;
}
