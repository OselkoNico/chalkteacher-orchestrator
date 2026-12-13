import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFeed } from './feed';
import type { FeedBatch, RunResult } from '../../src/core/live';

const done: RunResult = {
  ok: true,
  summary: 'Hecho.',
  error: null,
  usage: null,
  files: [],
  sessionId: null,
  permission: null,
};
const request = { tool: 'Bash', command: 'npm install zod', reason: 'pruebas', what: '' };

describe('canal de los alumnos hacia la ventana', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('junta los eventos en un lote numerado', () => {
    const sent: FeedBatch[] = [];
    const feed = createFeed({ send: (b) => sent.push(b), flushMs: 50 });
    for (let i = 0; i < 100; i++)
      feed.event(i % 5 === 0 ? 'T1' : 'T2', { kind: 'nota', text: `${i}` });
    expect(sent).toHaveLength(0);
    vi.advanceTimersByTime(50);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.run).toBe(feed.run);
    expect(sent[0]?.items.map((i) => i.seq)).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
  });

  it('el fin y los permisos salen al momento, detrás de lo pendiente', () => {
    const sent: FeedBatch[] = [];
    const feed = createFeed({ send: (b) => sent.push(b) });
    feed.event('T1', { kind: 'nota', text: 'antes' });
    feed.done('T1', done);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.items.map((i) => i.type)).toEqual(['evento', 'fin']);
    feed.ask('T2', request);
    expect(sent[1]?.items.map((i) => [i.type, i.seq])).toEqual([['permiso', 3]]);
    // No queda nada programado que repita lo ya enviado.
    vi.advanceTimersByTime(1000);
    expect(sent).toHaveLength(2);
  });

  it('al recargar la ventana da lo último de cada tarea, en orden', () => {
    const feed = createFeed({ send: () => undefined, keepPerTask: 3 });
    for (let i = 0; i < 5; i++) feed.event('T1', { kind: 'nota', text: `${i}` });
    feed.event('T2', { kind: 'nota', text: 'otra' });
    feed.ask('T2', request);
    const asking = feed.snapshot(['T1', 'T2'], () => true);
    expect(asking.running).toEqual(['T1', 'T2']);
    expect(asking.items.map((i) => `${i.taskId}:${i.seq}`)).toEqual([
      'T1:3',
      'T1:4',
      'T1:5',
      'T2:6',
      'T2:7',
    ]);
    // Un permiso que ya respondiste no vuelve a salir.
    const answered = feed.snapshot(['T1', 'T2'], () => false);
    expect(answered.items.some((i) => i.type === 'permiso')).toBe(false);
  });

  it('solo recuerda las tareas más recientes', () => {
    const feed = createFeed({ send: () => undefined, keepTasks: 2 });
    feed.event('T1', { kind: 'nota', text: '1' });
    feed.event('T2', { kind: 'nota', text: '2' });
    feed.event('T3', { kind: 'nota', text: '3' });
    expect(feed.snapshot([], () => false).items.map((i) => i.taskId)).toEqual(['T2', 'T3']);
  });
});
