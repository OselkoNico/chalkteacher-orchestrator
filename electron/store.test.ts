import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDemoClassroom } from '../src/core/demo';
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
    let state = createDemoClassroom(T0);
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
    const state = createDemoClassroom(T0);
    store.save(state);
    store.save({ ...state, tasks: state.tasks.slice(0, 2) });
    expect(store.load()?.tasks.map((t) => t.id)).toEqual(['T1', 'T2']);
    store.close();
  });

  it('no guarda un estado que no pasa el esquema', () => {
    const store = openStore(tempFile());
    const broken = { ...createDemoClassroom(T0), nextTaskNumber: -3 };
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
