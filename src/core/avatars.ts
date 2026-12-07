import type { ClassroomState } from './types';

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

/** El primer animal del catálogo de esa IA que no tiene ya otro alumno. */
export function nextStudentAnimal(state: ClassroomState, providerId: string): StudentAnimal {
  const used = new Set(state.agents.map((a) => a.animal));
  const own = studentCatalog(providerId);
  // Primero los que eligió Osel, en su orden; luego el resto del catálogo.
  const chosen = (state.studentOrder[providerId] ?? [])
    .map((id) => own.find((a) => a.id === id))
    .filter((a): a is StudentAnimal => a !== undefined);
  const catalog = [...chosen, ...own.filter((a) => !chosen.includes(a))];
  return (
    catalog.find((a) => !used.has(a.id)) ??
    ALL.find((a) => !used.has(a.id)) ??
    catalog[state.agents.length % catalog.length] ?? { id: 'zorro', name: 'Zorro' }
  );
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

export function legacyAnimal(value: string): string {
  return LEGACY[value] ?? value;
}
