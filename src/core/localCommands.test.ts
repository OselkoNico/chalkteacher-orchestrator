import { describe, expect, it } from 'vitest';
import { deliver, sampleClassroom } from './fixtures/classroom';
import { answerLocally } from './localCommands';
import { isLocalCommand } from './teacherBrain';

const T0 = 1_000_000;

describe('lo que el chat contesta sin gastar tokens', () => {
  it('reconoce solo sus frases; lo demás va al profesor', () => {
    for (const text of ['¿Cómo va?', 'archivos', 'Aprueba T1', 'activa t4', 'Ayuda']) {
      expect(isLocalCommand(text), text).toBe(true);
    }
    expect(isLocalCommand('Quiero que el login funcione con Enter')).toBe(false);
  });

  it('resume qué hace cada alumno', () => {
    const answer = answerLocally(sampleClassroom(T0), '¿Cómo va?');
    expect(answer.reply).toContain('Zorro: T2');
    expect(answer.reply).toContain('Capibara: T1');
    expect(answer.reply).toContain('Mapache: libre');
    expect(answer.reply).toContain('Esperando: T3');
    expect(answer.command).toBeUndefined();
  });

  it('solo aprueba tareas en revisión', () => {
    const state = sampleClassroom(T0);
    expect(answerLocally(state, 'aprueba T1').command).toBeUndefined();
    expect(answerLocally(state, 'aprueba T99').reply).toContain('No encuentro T99');
    const delivered = deliver(state, 'T1', T0 + 1000);
    expect(answerLocally(delivered, 'Aprueba T1').command).toEqual({
      type: 'approve',
      taskId: 'T1',
    });
  });

  it('activa ideas y nada más', () => {
    const state = sampleClassroom(T0);
    expect(answerLocally(state, 'activa T4').command).toEqual({
      type: 'activateIdea',
      taskId: 'T4',
    });
    expect(answerLocally(state, 'activa T1').command).toBeUndefined();
  });

  it('dice qué archivos se están tocando, también lo entregado sin aprobar', () => {
    const state = sampleClassroom(T0);
    expect(answerLocally(state, '¿Qué archivos tocan?').reply).toContain('nadie');
    const delivered = deliver(state, 'T1', T0 + 1000, 'src/portada/Hero.tsx');
    expect(answerLocally(delivered, 'archivos').reply).toContain(
      'Capibara (T1, entregada sin aprobar): src/portada/Hero.tsx',
    );
  });

  it('la ayuda explica que lo demás se habla con el profesor', () => {
    expect(answerLocally(sampleClassroom(T0), 'ayuda').reply).toContain('preparamos juntos');
  });
});
