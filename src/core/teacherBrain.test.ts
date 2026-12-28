import { describe, expect, it } from 'vitest';
import { sampleClassroom } from './fixtures/classroom';
import {
  buildTeacherPrompt,
  emptyClassroom,
  EMPTY_MEMORY,
  fichaToInput,
  hireableAnimals,
  isLocalCommand,
  MEMORY_LIMITS,
  programadaLabel,
  remember,
  teacherSystemPrompt,
  TeacherConfigSchema,
  TeacherReplySchema,
  transferBlocker,
  withoutClaude,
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
  gate: false,
  dependsOn: [],
  providerId: 'codex',
  assignedAgentId: null,
  destination: 'pizarra',
  scheduledAt: null,
  repeat: null,
};

describe('profesor real', () => {
  it('lo que sabe hacer el código no llega al modelo', () => {
    expect(isLocalCommand('¿Cómo va?')).toBe(true);
    expect(isLocalCommand('aprueba T3')).toBe(true);
    expect(isLocalCommand('Quiero que el login recuerde la sesión')).toBe(false);
  });

  it('el encargo lleva el aula, la ficha y tu mensaje', () => {
    const state = sampleClassroom(0);
    const prompt = buildTeacherPrompt(state, 'cámbialo a mucho esfuerzo', ficha);
    expect(prompt).toContain('<aula>');
    expect(prompt).toContain(state.agents[0]?.id ?? '');
    expect(prompt).toContain('"title":"Saludo a Osel"');
    expect(prompt).toContain('<osel>\ncámbialo a mucho esfuerzo\n</osel>');
  });

  it('convierte la ficha en una tarea válida para el motor', () => {
    const result = fichaToInput(sampleClassroom(0), ficha);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.input.files).toEqual(['saludo.ts']);
      expect(result.input.zone).toBe('saludo');
      expect(result.input.providerId).toBe('codex');
    }
  });

  it('un alumno inventado o sin descripción no se apunta', () => {
    const state = sampleClassroom(0);
    const bad = fichaToInput(state, { ...ficha, description: '', assignedAgentId: 'nadie' });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors).toContain('Falta qué hay que hacer');
  });

  it('el alumno elegido manda sobre la IA', () => {
    const state = sampleClassroom(0);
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

describe('memoria del profesor', () => {
  it('apunta cada recuerdo en su capa y no repite', () => {
    const first = remember(EMPTY_MEMORY, [
      { scope: 'general', text: 'Prefiero tareas pequeñas' },
      { scope: 'proyecto', text: 'Las pruebas van con npm test' },
    ]);
    expect(first.memory.general).toBe('- Prefiero tareas pequeñas');
    expect(first.memory.proyecto).toBe('- Las pruebas van con npm test');
    const again = remember(first.memory, [{ scope: 'general', text: 'Prefiero tareas pequeñas' }]);
    expect(again.saved).toEqual([]);
    expect(again.memory).toEqual(first.memory);
  });

  it('si no cabe, lo dice y no borra nada', () => {
    const full = { general: 'x'.repeat(MEMORY_LIMITS.general - 5), proyecto: '' };
    const result = remember(full, [{ scope: 'general', text: 'algo nuevo y largo' }]);
    expect(result.full).toEqual(['algo nuevo y largo']);
    expect(result.memory).toEqual(full);
  });

  it('va en las instrucciones como foto fija, y sin memoria no ocupa nada', () => {
    const prompt = teacherSystemPrompt('León', {
      general: '- Sin emojis',
      proyecto: '- Usa Vitest',
    });
    expect(prompt).toContain('Eres el Profesor León');
    expect(prompt).toContain('<recuerdos_generales>\n- Sin emojis');
    expect(prompt).toContain('<recuerdos_del_proyecto>\n- Usa Vitest');
    expect(teacherSystemPrompt('León')).not.toContain('recuerdos_');
  });

  it('ningún profesor se llama como un alumno', () => {
    const state = sampleClassroom(0);
    const names = hireableAnimals(state).map((a) => a.name);
    for (const agent of state.agents) expect(names).not.toContain(agent.name);
    expect(names).toContain('Búho');
  });
});

describe('destino de la ficha', () => {
  const state = sampleClassroom(0);
  const now = new Date('2026-12-06T12:00').getTime();

  it('pizarra arranca ya, el baúl la deja como idea', () => {
    const board = fichaToInput(state, ficha, now);
    expect(board.ok && board.input.start).toBe('ahora');
    const chest = fichaToInput(state, { ...ficha, destination: 'baul' }, now);
    expect(chest.ok && chest.input.start).toBe('idea');
  });

  it('una programada lleva su hora, y no vale sin hora ni en el pasado', () => {
    const later = fichaToInput(
      state,
      { ...ficha, destination: 'programada', scheduledAt: '2026-12-07T09:30' },
      now,
    );
    expect(later.ok && later.input.start).toBe('programada');
    expect(later.ok && later.input.scheduledAt).toBe(new Date('2026-12-07T09:30').getTime());
    const none = fichaToInput(state, { ...ficha, destination: 'programada' }, now);
    expect(none.ok).toBe(false);
    const past = fichaToInput(
      state,
      { ...ficha, destination: 'programada', scheduledAt: '2026-12-05T09:30' },
      now,
    );
    expect(!past.ok && past.errors).toContain('La hora de la programada ya ha pasado');
  });

  it('una programada sin hora vale si espera a otra tarea', () => {
    const waits = fichaToInput(
      state,
      { ...ficha, destination: 'programada', dependsOn: ['t1'] },
      now,
    );
    expect(waits.ok && waits.input).toMatchObject({
      start: 'programada',
      scheduledAt: null,
      dependsOn: ['T1'],
    });
    expect(programadaLabel({ scheduledAt: null, dependsOn: ['T1'] })).toBe('cuando termine T1');
    expect(programadaLabel({ scheduledAt: null, dependsOn: ['T1', 'T2', 'T3'] })).toBe(
      'cuando terminen T1, T2 y T3',
    );
    const missing = fichaToInput(
      state,
      { ...ficha, destination: 'programada', dependsOn: ['T99'] },
      now,
    );
    expect(!missing.ok && missing.errors).toContain('La tarea T99 no existe');
  });

  it('el profesor sabe qué hora es para programar', () => {
    const prompt = buildTeacherPrompt(state, 'mañana a las 9', null, new Date('2026-12-06T12:05'));
    expect(prompt.startsWith('<ahora>2026-12-06T12:05</ahora>')).toBe(true);
  });
});

describe('trasladar al profesor', () => {
  it('no se va con tareas en marcha o por revisar, y dice cuáles', () => {
    const state = sampleClassroom(0);
    const busy = state.tasks.filter((t) => t.status === 'en_marcha' || t.status === 'en_revision');
    expect(busy.length).toBeGreaterThan(0);
    const reason = transferBlocker(state);
    expect(reason).toContain(busy[0]?.id ?? '?');
    expect(transferBlocker(emptyClassroom(state))).toBeNull();
  });

  it('un aula nueva conserva los pupitres pero sin tareas ni historial', () => {
    const state = sampleClassroom(0);
    const fresh = emptyClassroom(state);
    expect(fresh.agents.map((a) => a.id)).toEqual(state.agents.map((a) => a.id));
    expect(fresh.agents.every((a) => a.currentTaskId === null)).toBe(true);
    expect(fresh.tasks).toEqual([]);
    expect(fresh.log).toEqual([]);
    expect(fresh.nextTaskNumber).toBe(1);
  });
});

describe('personalidad del profesor', () => {
  it('directo es el de siempre; las demás añaden una línea de tono', () => {
    expect(teacherSystemPrompt('Búho', undefined, { personality: 'directo' })).toBe(
      teacherSystemPrompt('Búho'),
    );
    expect(teacherSystemPrompt('Búho', undefined, { personality: 'didactico' })).toContain(
      'Tu personalidad: didáctico',
    );
  });

  it('un profesor guardado sin personalidad sigue valiendo', () => {
    const saved = { animal: 'buho', provider: 'claude', model: 'opus', effort: 'media' };
    expect(TeacherConfigSchema.parse(saved).personality).toBeUndefined();
    expect(TeacherConfigSchema.safeParse({ ...saved, personality: 'malvado' }).success).toBe(false);
  });
});

describe('el profesor en Windows', () => {
  it('no cuenta con los alumnos Claude ni hace tareas él mismo si usa Claude Code', () => {
    const state = withoutClaude(sampleClassroom(0));
    const prompt = buildTeacherPrompt(state, 'hola', null, new Date(), null, false);
    expect(prompt).toContain('IAs: codex (');
    expect(prompt).not.toContain('IA claude');
    expect(prompt).toContain('doItMyself=false');
    const added = fichaToInput(state, { ...ficha, providerId: 'claude', assignedAgentId: null });
    expect(added.ok && added.input.providerId).toBe('codex');
  });
});
