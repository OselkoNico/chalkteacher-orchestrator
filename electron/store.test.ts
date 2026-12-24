import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { sampleClassroom } from '../src/core/fixtures/classroom';
import { reducer } from '../src/core/engine';
import type { SetAside } from '../src/core/salvage';
import { KEEP_BACKUPS, openStore } from './store';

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

/** Cambia la base por fuera, como la dejaría un fallo. */
function tamper(file: string, sql: string, ...values: string[]) {
  const db = new DatabaseSync(file);
  db.prepare(sql).run(...values);
  db.close();
}
function query(file: string, sql: string) {
  const db = new DatabaseSync(file);
  const rows = db.prepare(sql).all();
  db.close();
  return rows.map((row) => ({ ...row }));
}

describe('una pizarra con algo dañado', () => {
  function damaged(...changes: [string, ...string[]][]) {
    const file = tempFile();
    const backupDir = join(file, '..', 'backups');
    const state = sampleClassroom(T0);
    const first = openStore(file);
    first.save(state);
    first.close();
    for (const [sql, ...values] of changes) tamper(file, sql, ...values);
    const told: { pieces: SetAside[]; copy: string | null }[] = [];
    const store = openStore(file, {
      backupDir,
      onSetAside: (pieces, copy) => told.push({ pieces, copy }),
    });
    return { file, state, store, told };
  }

  it('aparta solo la tarea que no vale, la guarda tal cual y hace antes una copia', () => {
    const { file, state, store, told } = damaged([
      "UPDATE tareas SET datos = json_set(datos, '$.status', 'inventado') WHERE id = 'T2'",
    ]);
    const loaded = store.load();
    expect(loaded?.tasks.map((t) => t.id)).toEqual(
      state.tasks.map((t) => t.id).filter((id) => id !== 'T2'),
    );
    expect(loaded?.agents.map((a) => a.id)).toEqual(state.agents.map((a) => a.id));
    // Su número no se reutiliza.
    expect(loaded?.nextTaskNumber).toBe(state.nextTaskNumber);
    expect(told).toHaveLength(1);
    expect(told[0]?.pieces.map((p) => p.what)).toEqual(['T2']);

    // La copia tiene la tarea dañada como estaba; la base, el original aparte.
    const copy = told[0]?.copy ?? '';
    expect(query(copy, 'SELECT id FROM tareas')).toHaveLength(state.tasks.length);
    const [aside] = query(file, 'SELECT que, datos FROM apartadas');
    expect(aside?.['que']).toBe('T2');
    expect(JSON.parse(String(aside?.['datos']))).toMatchObject({ id: 'T2', status: 'inventado' });

    // Ya está arreglada: no se vuelve a avisar, y guardar no borra lo apartado.
    if (loaded) store.save(loaded);
    expect(store.load()).toEqual(loaded);
    expect(told).toHaveLength(1);
    expect(query(file, 'SELECT id FROM apartadas')).toHaveLength(1);
    store.close();
  });

  it('una fila que ni siquiera es JSON tampoco vacía la pizarra', () => {
    const { store, state, told } = damaged([
      "UPDATE tareas SET datos = '{\"id\": \"T1' WHERE id = 'T1'",
    ]);
    expect(store.load()?.tasks).toHaveLength(state.tasks.length - 1);
    expect(told[0]?.pieces).toEqual([{ what: 'T1', data: '{"id": "T1' }]);
    store.close();
  });

  it('si se pierde el resto del aula, las tareas siguen', () => {
    for (const change of [
      "UPDATE aula SET valor = 'roto' WHERE clave = 'estado'",
      "DELETE FROM aula WHERE clave = 'estado'",
    ]) {
      const { store, state } = damaged([change]);
      const loaded = store.load();
      expect(loaded?.tasks.map((t) => t.id)).toEqual(state.tasks.map((t) => t.id));
      expect(loaded?.providers.length).toBeGreaterThan(0);
      // Una tarea nueva no puede llevar un número que ya existe.
      const numbers = state.tasks.map((t) => Number(t.id.slice(1)));
      expect(loaded?.nextTaskNumber).toBeGreaterThan(Math.max(...numbers));
      store.close();
    }
  });

  it('el aula de otro proyecto se recupera igual', () => {
    const { store, state, told } = damaged();
    const tasks = state.tasks.map((t, i) => (i === 0 ? { ...t, title: 7 } : t));
    store.setSetting('aula:/b', JSON.stringify({ ...state, tasks }));
    store.setSetting('aula:/c', '{roto');
    expect(store.loadSetting('aula:/a')).toBeNull();
    expect(store.loadSetting('aula:/b')?.tasks).toHaveLength(state.tasks.length - 1);
    expect(store.loadSetting('aula:/b')?.tasks).toHaveLength(state.tasks.length - 1);
    expect(store.loadSetting('aula:/c')?.tasks).toEqual([]);
    expect(told.map((x) => x.pieces[0]?.what)).toEqual(['T1', 'aula']);
    expect(told[1]?.pieces[0]?.data).toBe('{roto');
    store.close();
  });

  it('sin poder hacer la copia, se aparta igual', () => {
    const { file, store } = damaged(["UPDATE tareas SET datos = 'x' WHERE id = 'T1'"]);
    store.close();
    writeFileSync(join(file, '..', 'ocupado'), '');
    const told: (string | null)[] = [];
    const again = openStore(file, {
      backupDir: join(file, '..', 'ocupado'),
      onSetAside: (_pieces, copy) => told.push(copy),
    });
    expect(again.load()?.tasks.length).toBeGreaterThan(0);
    expect(told).toEqual([null]);
    again.close();
  });
});

describe('copias diarias', () => {
  it('una al día, con lo de antes de guardar, y solo las últimas', () => {
    const file = tempFile();
    const backupDir = join(file, '..', 'backups');
    let day = 1;
    const store = openStore(file, { backupDir, now: () => new Date(2026, 0, day, 12) });
    const state = sampleClassroom(T0);
    store.save(state); // Aún no había nada que copiar.
    expect(existsSync(backupDir)).toBe(false);
    for (day = 2; day <= 11; day += 1) {
      store.save({ ...state, tasks: [] });
      store.save(state);
    }
    const copies = readdirSync(backupDir).sort();
    expect(copies).toHaveLength(KEEP_BACKUPS);
    expect(copies.at(-1)).toBe('chalkteacher-2026-01-11.db');
    // La del día es de antes del primer cambio, no la pizarra vaciada después.
    const copy = openStore(join(backupDir, copies.at(-1) ?? ''));
    expect(copy.load()?.tasks).toHaveLength(state.tasks.length);
    copy.close();
    store.close();
  });
});
