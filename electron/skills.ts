import { constants } from 'node:fs';
import { open, readdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { MAX_SKILLS, parseSkill, SKILL_DIRS, uniqueSkills, type Skill } from '../src/core/skills';

/** Solo hace falta la cabecera: nunca se lee el SKILL.md entero aquí. */
const HEAD_BYTES = 4096;

/**
 * Las skills del repositorio, leyendo solo la cabecera de cada SKILL.md.
 * Los enlaces simbólicos no se siguen, así nada de fuera del proyecto entra
 * en el prompt del profesor.
 */
export async function findSkills(repo: string): Promise<Skill[]> {
  const found: Skill[] = [];
  for (const dir of SKILL_DIRS) {
    let entries;
    try {
      entries = await readdir(join(repo, dir), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (found.length >= MAX_SKILLS * 2) break;
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const path = `${dir}/${entry.name}/SKILL.md`;
      const head = await readHead(join(repo, path));
      if (head === null) continue;
      const skill = parseSkill(head, path, entry.name);
      if (skill) found.push(skill);
    }
  }
  const tracked = await trackedSkills(repo);
  return uniqueSkills(found).map((s) => ({ ...s, committed: tracked.has(s.path) }));
}

/** Los SKILL.md que git ya tiene en un commit (en la rama actual). */
async function trackedSkills(repo: string): Promise<Set<string>> {
  try {
    const { stdout } = await promisify(execFile)(
      'git',
      ['-C', repo, 'ls-tree', '-r', '--name-only', 'HEAD', '--', ...SKILL_DIRS],
      { timeout: 10_000, maxBuffer: 1024 * 1024 },
    );
    return new Set(stdout.split('\n').filter((line) => line.endsWith('/SKILL.md')));
  } catch {
    return new Set();
  }
}

async function readHead(file: string): Promise<string | null> {
  let handle;
  try {
    // O_NOFOLLOW: un SKILL.md que es un enlace simbólico no se abre.
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = await handle.stat();
    if (!stat.isFile()) return null;
    const buffer = Buffer.alloc(Math.min(HEAD_BYTES, stat.size));
    await handle.read(buffer, 0, buffer.length, 0);
    return buffer.toString('utf8');
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}
