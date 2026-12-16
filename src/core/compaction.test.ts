import { describe, expect, it } from 'vitest';
import { COMPACT_AFTER, compactRecap, shouldCompact, turnContext } from './compaction';
import { buildTeacherPrompt, emptyClassroom } from './teacherBrain';
import { sampleClassroom } from './fixtures/classroom';

const usage = (inputTokens: number, cachedTokens: number) => ({
  inputTokens,
  cachedTokens,
  outputTokens: 500,
  costUsd: null,
});

describe('compresión del contexto del profesor', () => {
  it('comprime cuando un turno ya mueve demasiado contexto', () => {
    expect(turnContext(null)).toBe(0);
    expect(shouldCompact(null)).toBe(false);
    expect(shouldCompact(usage(2_000, 40_000))).toBe(false);
    expect(shouldCompact(usage(10_000, COMPACT_AFTER))).toBe(true);
  });

  it('el resumen lleva tus palabras literales y su última respuesta, sin llamar a un modelo', () => {
    const recap = compactRecap(
      ['Quiero un botón «Exportar»', 'que sea CSV'],
      'Vale, lo pongo en la barra.',
    );
    expect(recap).toContain('Quiero un botón «Exportar»');
    expect(recap).toContain('que sea CSV');
    expect(recap).toContain('Vale, lo pongo en la barra.');
    expect(compactRecap([], 'Hola')).not.toContain('literal');
  });

  it('el resumen entra en el siguiente mensaje solo cuando lo hay', () => {
    const state = emptyClassroom(sampleClassroom(0));
    expect(buildTeacherPrompt(state, 'sigue', null)).not.toContain('<resumen_de_la_charla>');
    const prompt = buildTeacherPrompt(state, 'sigue', null, new Date(), 'resumen');
    expect(prompt).toContain('<resumen_de_la_charla>\nresumen\n</resumen_de_la_charla>');
  });
});
