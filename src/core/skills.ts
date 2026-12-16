import { z } from 'zod';

/**
 * Skills que se cargan poco a poco. Una skill es una carpeta con un SKILL.md
 * (el formato estándar: cabecera YAML con `name` y `description`, y debajo
 * las instrucciones). El profesor solo recibe la lista de nombres, una línea
 * de cada una y su ruta; lee el SKILL.md entero solo cuando la tarea lo pide.
 * Así diez skills cuestan unas pocas líneas por sesión, no diez documentos.
 *
 * Se buscan en el propio repositorio, donde ya las leen los CLI de los
 * alumnos: `.claude/skills/` (Claude Code) y `.agents/skills/` (Codex).
 */

/** Carpetas del repositorio donde viven las skills. */
export const SKILL_DIRS = ['.claude/skills', '.agents/skills'] as const;
/** Skills que entran en la lista; el resto se ignora para no inflar el prompt. */
export const MAX_SKILLS = 30;
/** Largo de la descripción que ve el profesor. */
export const SKILL_DESCRIPTION_MAX = 200;

export const SkillSchema = z.object({
  name: z.string().min(1).max(64),
  description: z.string().max(SKILL_DESCRIPTION_MAX),
  /** Ruta relativa a la raíz del repositorio, con barras normales. */
  path: z.string().min(1).max(300),
  /**
   * Está en un commit. Las tareas trabajan en su propia carpeta, creada desde
   * el último commit: una skill sin commit no les llega.
   */
  committed: z.boolean().default(true),
});
export type Skill = z.infer<typeof SkillSchema>;
export const SkillListSchema = z.array(SkillSchema).max(MAX_SKILLS);

/**
 * Lee la cabecera de un SKILL.md. Solo `name` y `description`, en una línea
 * cada una (con o sin comillas). Sin cabecera o sin descripción, no es una
 * skill que el profesor sepa cuándo usar: devuelve null.
 */
export function parseSkill(text: string, path: string, folder: string): Skill | null {
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text.replace(/^\uFEFF/, ''))?.[1];
  if (!head) return null;
  const field = (key: string) => {
    const match = new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(head)?.[1]?.trim() ?? '';
    return match.replace(/^(['"])(.*)\1$/, '$2').trim();
  };
  const description = oneLine(field('description'));
  if (!description) return null;
  const name = oneLine(field('name')) || folder;
  const parsed = SkillSchema.safeParse({
    name: name.slice(0, 64),
    description: description.slice(0, SKILL_DESCRIPTION_MAX),
    path,
  });
  return parsed.success ? parsed.data : null;
}

/** Sin saltos de línea ni etiquetas: así una skill no puede colarse en el resto del prompt. */
function oneLine(text: string): string {
  return text.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
}

/** Una por nombre (gana la primera carpeta), ordenadas y con tope. */
export function uniqueSkills(skills: readonly Skill[]): Skill[] {
  const seen = new Set<string>();
  const out: Skill[] = [];
  for (const skill of skills) {
    const key = skill.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(skill);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name)).slice(0, MAX_SKILLS);
}

/**
 * Crear, cambiar o borrar skills es cosa del profesor: los alumnos solo las
 * leen. Va siempre, haya skills o no, para que sepa que puede hacerlo.
 */
export const SKILL_KEEPER_RULE =
  'Las skills del proyecto las mantienes tú: si Osel te pide crear, cambiar o borrar una, hazlo tú mismo (doItMyself) en .claude/skills/<nombre>/SKILL.md, con cabecera YAML de name y description (una línea que diga cuándo usarla) y las instrucciones debajo. Los alumnos solo pueden leerlas. Recuérdale que la confirme con un commit: hasta entonces las tareas no la ven.';

/** La lista que va en las instrucciones del profesor. Vacía si no hay skills. */
export function skillsIndex(all: readonly Skill[]): string[] {
  // Solo las que están en un commit: las demás no existen en la carpeta de la tarea.
  const skills = all.filter((s) => s.committed);
  if (skills.length === 0) return [];
  return [
    '',
    '<skills>',
    ...skills.map((s) => `- ${s.name}: ${s.description} (${s.path})`),
    '</skills>',
    'Son las skills del proyecto: aquí solo tienes su resumen. Lee el SKILL.md de una (con Read) solo cuando la tarea la necesite, y nunca todas. Si una encaja con la ficha, cita su ruta en description para que el alumno la siga.',
  ];
}
