import { describe, expect, it } from 'vitest';
import { createDemoClassroom } from './demo';
import {
  buildTeacherPrompt,
  fichaToInput,
  isLocalCommand,
  TeacherReplySchema,
  type Ficha,
} from './teacherBrain';

const ficha: Ficha = {
  title: 'Saludo a Osel',
  description: 'Cambia saludo.ts para que exporte «hola, Osel».',
  doneWhen: 'saludo.ts exporta «hola, Osel»',
  zone: 'Saludo',
  files: ['./saludo.ts'],
  limits: '',
  budget: 'bajo',
  providerId: 'codex',
  assignedAgentId: null,
};

describe('profesor real', () => {
  it('lo que sabe hacer el código no llega al modelo', () => {
    expect(isLocalCommand('¿Cómo va?')).toBe(true);
    expect(isLocalCommand('aprueba T3')).toBe(true);
    expect(isLocalCommand('Quiero que el login recuerde la sesión')).toBe(false);
  });

  it('el encargo lleva el aula, la ficha y tu mensaje', () => {
    const state = createDemoClassroom(0);
    const prompt = buildTeacherPrompt(state, 'cámbialo a mucho esfuerzo', ficha);
    expect(prompt).toContain('<aula>');
    expect(prompt).toContain(state.agents[0]?.id ?? '');
    expect(prompt).toContain('"title":"Saludo a Osel"');
    expect(prompt).toContain('<osel>\ncámbialo a mucho esfuerzo\n</osel>');
  });

  it('convierte la ficha en una tarea válida para el motor', () => {
    const result = fichaToInput(createDemoClassroom(0), ficha);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.input.files).toEqual(['saludo.ts']);
      expect(result.input.zone).toBe('saludo');
      expect(result.input.providerId).toBe('codex');
    }
  });

  it('un alumno inventado o sin descripción no se apunta', () => {
    const state = createDemoClassroom(0);
    const bad = fichaToInput(state, { ...ficha, description: '', assignedAgentId: 'nadie' });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors).toContain('Falta qué hay que hacer');
  });

  it('el alumno elegido manda sobre la IA', () => {
    const state = createDemoClassroom(0);
    const agent = state.agents.find((a) => a.providerId === 'claude');
    const result = fichaToInput(state, { ...ficha, assignedAgentId: agent?.id ?? null });
    expect(result.ok && result.input.providerId).toBe('claude');
  });

  it('recorta lo que se pasa de largo en vez de perder la ficha', () => {
    const parsed = TeacherReplySchema.parse({
      reply: 'ok',
      ready: true,
      ficha: { ...ficha, title: 'x'.repeat(500), files: Array(30).fill('a.ts') },
    });
    expect(parsed.ficha?.title).toHaveLength(120);
    expect(parsed.ficha?.files).toHaveLength(20);
  });
});
