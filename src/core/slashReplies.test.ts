import { describe, expect, it } from 'vitest';
import {
  slashHelp,
  slashMemory,
  slashModelList,
  slashSkills,
  slashStatus,
  slashUsage,
} from './slashReplies';
import type { TeacherConfig } from './teacherBrain';

const claude: TeacherConfig = {
  animal: 'buho',
  provider: 'claude',
  model: 'opus',
  effort: 'media',
};

describe('respuestas de los comandos con barra', () => {
  it('/help lista los de la IA del profesor, sin alias', () => {
    const help = slashHelp('codex');
    expect(help).toContain('Codex');
    expect(help).toContain('`/new`');
    expect(help).toContain('`/model [modelo] [esfuerzo]`');
    expect(help).not.toContain('/effort');
    expect(slashHelp('claude')).not.toContain('/reset');
  });

  it('/status dice con qué piensa y cuánto contexto movió el último turno', () => {
    const status = slashStatus(
      claude,
      true,
      { inputTokens: 1000, outputTokens: 10, cachedTokens: 40_000, costUsd: null },
      'Directo',
    );
    expect(status).toContain('Claude Code');
    expect(status).toContain('opus');
    expect(status).toContain('media');
    expect(status).toContain('abierta');
    expect(status).toMatch(/41 mil tokens/);
    expect(slashStatus(claude, false, null, 'Directo')).toContain('aún sin dato');
  });

  it('/usage enseña las dos ventanas, o que aún no hay dato', () => {
    const now = Date.UTC(2026, 11, 16, 12);
    expect(slashUsage('claude', { claude: null, codex: null }, now)).toContain('Aún no sé');
    const usage = slashUsage(
      'claude',
      {
        codex: null,
        claude: {
          fiveHour: { usedPercent: 42.4, resetsAt: now + 3600_000 },
          weekly: null,
          seenAt: now,
        },
      },
      now,
    );
    expect(usage).toContain('42 % usado');
    expect(usage).toContain('Semana: sin dato');
  });

  it('/memory y /skills', () => {
    expect(slashMemory({ general: '', proyecto: '' })).toContain('vacía');
    expect(slashMemory({ general: 'Usa Vitest', proyecto: '' })).toContain('Usa Vitest');
    expect(slashSkills([])).toContain('no tiene skills');
    expect(
      slashSkills([{ name: 'notes', description: 'Release notes', path: 'x', committed: false }]),
    ).toContain('sin commit');
  });

  it('/model sin nada lista los modelos con un ejemplo de su CLI', () => {
    const list = slashModelList({ ...claude, provider: 'codex', model: 'gpt-6.2-sol' }, [
      { value: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' },
    ]);
    expect(list).toContain('**gpt-6.2-sol**');
    expect(list).toContain('`/model gpt-6.2-sol alta`');
    expect(slashModelList(claude, [])).toContain('No he podido');
  });
});
