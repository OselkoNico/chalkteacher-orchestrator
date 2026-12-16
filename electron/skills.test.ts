import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findSkills } from './skills';

function skill(repo: string, dir: string, name: string, description: string) {
  mkdirSync(join(repo, dir, name), { recursive: true });
  writeFileSync(
    join(repo, dir, name, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${description}\n---\n\n${'body '.repeat(5000)}`,
  );
}

describe('skills del repositorio', () => {
  it('las de .claude/skills y .agents/skills, sin enlaces que salgan del proyecto', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'skills-'));
    skill(repo, '.claude/skills', 'deploy', 'Deploy the app');
    skill(repo, '.agents/skills', 'release', 'Release notes');
    skill(repo, '.agents/skills', 'deploy', 'Duplicate, ignored');
    // Un enlace a una carpeta de fuera no se sigue.
    const outside = mkdtempSync(join(tmpdir(), 'fuera-'));
    skill(outside, 'x', 'secret', 'Should never show');
    symlinkSync(join(outside, 'x', 'secret'), join(repo, '.claude/skills', 'secret'));

    expect(await findSkills(repo)).toEqual([
      { name: 'deploy', description: 'Deploy the app', path: '.claude/skills/deploy/SKILL.md' },
      { name: 'release', description: 'Release notes', path: '.agents/skills/release/SKILL.md' },
    ]);
  });

  it('sin carpetas de skills, ninguna', async () => {
    expect(await findSkills(mkdtempSync(join(tmpdir(), 'vacio-')))).toEqual([]);
  });
});
