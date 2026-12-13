import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { sampleClassroom } from '../src/core/fixtures/classroom';
import { reducer } from '../src/core/engine';
import { openStore } from './store';

const T0 = 1_000_000;
const dirs: string[] = [];

function tempFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'chalkteacher-'));
  dirs.push(dir);
  return join(dir, 'aula.db');
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('guardado en SQLite', () => {
  it('una base nueva no tiene aula', () => {
    const store = openStore(tempFile());
    expect(store.load()).toBeNull();
    store.close();
  });

  it('recupera el aula igual tras cerrar y reabrir', () => {
    const file = tempFile();
    let state = sampleClassroom(T0);
    for (let i = 1; i <= 5; i++) state = reducer(state, { type: 'tick', now: T0 + i * 1000 });

    const first = openStore(file);
    first.save(state);
    first.close();

    const second = openStore(file);
    expect(second.load()).toEqual(state);
    second.close();
  });

  it('guardar otra vez sustituye las tareas, sin duplicarlas', () => {
    const store = openStore(tempFile());
    const state = sampleClassroom(T0);
    store.save(state);
    store.save({ ...state, tasks: state.tasks.slice(0, 2) });
    expect(store.load()?.tasks.map((t) => t.id)).toEqual(['T1', 'T2']);
    store.close();
  });

  it('no guarda un estado que no pasa el esquema', () => {
    const store = openStore(tempFile());
    const broken = { ...sampleClassroom(T0), nextTaskNumber: -3 };
    expect(() => store.save(broken)).toThrow();
    expect(store.load()).toBeNull();
    store.close();
  });
});

describe('ajustes por prefijo', () => {
  it('lista los profesores de cada proyecto, sin tomar % ni _ por comodines', () => {
    const store = openStore(tempFile());
    store.setSetting('profesor:/a/100%_x', 'uno');
    store.setSetting('profesor:/b', 'dos');
    store.setSetting('repo', '/a');
    expect(store.settingsWithPrefix('profesor:')).toEqual([
      { key: 'profesor:/a/100%_x', value: 'uno' },
      { key: 'profesor:/b', value: 'dos' },
    ]);
    expect(store.settingsWithPrefix('profesor:/a/100%')).toHaveLength(1);
    expect(store.settingsWithPrefix('profesor:/a/1000')).toHaveLength(0);
    store.close();
  });
});

describe('historial de conversaciones en SQLite', () => {
  const session = (id: string, at: number) => ({
    id,
    title: `charla ${id}`,
    startedAt: at,
    updatedAt: at,
    lines: [{ from: 'tu' as const, text: 'hola', at }],
  });

  it('lista las de cada proyecto, la más reciente primero, y abre una', () => {
    const store = openStore(tempFile());
    store.saveConversation('/a', session('1', 10));
    store.saveConversation('/a', session('2', 20));
    store.saveConversation('/b', session('3', 30));
    expect(store.listConversations('/a').map((s) => s.id)).toEqual(['2', '1']);
    expect(store.getConversation('/a', '1')?.lines).toHaveLength(1);
    expect(store.getConversation('/a', '3')).toBeNull();
    store.close();
  });

  it('una conversación se queda en su proyecto al actualizarla', () => {
    const store = openStore(tempFile());
    store.saveConversation('/a', session('1', 10));
    store.saveConversation('/b', session('1', 20));
    expect(store.listConversations('/a').map((s) => s.updatedAt)).toEqual([20]);
    expect(store.listConversations('/b')).toEqual([]);
    store.close();
  });

  it('guarda solo las 30 últimas de cada proyecto', () => {
    const store = openStore(tempFile());
    for (let i = 1; i <= 35; i++) store.saveConversation('/a', session(String(i), i));
    const ids = store.listConversations('/a').map((s) => s.id);
    expect(ids).toHaveLength(30);
    expect(ids.at(-1)).toBe('6');
    store.close();
  });
});

describe('jubilar al profesor', () => {
  it('borra los ajustes y las conversaciones de su proyecto, y nada más', () => {
    const store = openStore(tempFile());
    store.setSetting('profesor:/a', '{}');
    store.setSetting('profesor:/b', '{}');
    const lines = [{ from: 'tu' as const, text: 'hola', at: 1 }];
    store.saveConversation('/a', { id: '1', title: 'a', startedAt: 1, updatedAt: 1, lines });
    store.saveConversation('/b', { id: '2', title: 'b', startedAt: 1, updatedAt: 1, lines });
    store.deleteSetting('profesor:/a');
    store.deleteConversations('/a');
    expect(store.getSetting('profesor:/a')).toBeNull();
    expect(store.getSetting('profesor:/b')).toBe('{}');
    expect(store.listConversations('/a')).toEqual([]);
    expect(store.listConversations('/b')).toHaveLength(1);
    store.close();
  });
});
