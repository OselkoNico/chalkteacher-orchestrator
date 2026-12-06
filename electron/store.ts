import { DatabaseSync } from 'node:sqlite';
import { ClassroomStateSchema, TaskSchema, type ClassroomState } from '../src/core/types';

/**
 * Guarda el aula en SQLite (el módulo node:sqlite que trae Node, sin
 * dependencias nativas). Las tareas van en su propia tabla, una fila por
 * tarea; el resto del aula (IAs, alumnos, registro y contadores) en otra.
 * Todo se valida con Zod al guardar y al leer.
 */

/** Sube este número y añade una migración si cambia la forma de las tablas. */
export const SCHEMA_VERSION = 1;

export interface ClassroomStore {
  load(): ClassroomState | null;
  save(state: ClassroomState): void;
  /** Ajustes sueltos de la app, como la carpeta del repositorio. */
  getSetting(key: string): string | null;
  setSetting(key: string, value: string): void;
  /** Los ajustes cuya clave empieza por este prefijo (sin el prefijo de los ajustes). */
  settingsWithPrefix(prefix: string): { key: string; value: string }[];
  close(): void;
}

const RestSchema = ClassroomStateSchema.omit({ tasks: true });

export function openStore(file: string): ClassroomStore {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS aula (
      clave TEXT PRIMARY KEY,
      valor TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS tareas (
      id TEXT PRIMARY KEY,
      posicion INTEGER NOT NULL,
      datos TEXT NOT NULL
    ) STRICT;
  `);
  db.prepare(`INSERT OR IGNORE INTO aula (clave, valor) VALUES ('version', ?)`).run(
    String(SCHEMA_VERSION),
  );

  const readValue = db.prepare('SELECT valor FROM aula WHERE clave = ?');
  const writeValue = db.prepare(
    'INSERT INTO aula (clave, valor) VALUES (?, ?) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor',
  );
  // Sin LIKE: así ningún carácter de una ruta se toma por comodín.
  const readPrefix = db.prepare(
    'SELECT clave, valor FROM aula WHERE substr(clave, 1, length(?)) = ? ORDER BY clave',
  );
  const readTasks = db.prepare('SELECT datos FROM tareas ORDER BY posicion');
  const clearTasks = db.prepare('DELETE FROM tareas');
  const writeTask = db.prepare('INSERT INTO tareas (id, posicion, datos) VALUES (?, ?, ?)');

  return {
    load() {
      const row = readValue.get('estado');
      if (!row || typeof row['valor'] !== 'string') return null;
      const rest = RestSchema.safeParse(JSON.parse(row['valor']));
      if (!rest.success) return null;

      const tasks = [];
      for (const taskRow of readTasks.all()) {
        const task = TaskSchema.safeParse(JSON.parse(String(taskRow['datos'])));
        if (!task.success) return null;
        tasks.push(task.data);
      }
      const state = ClassroomStateSchema.safeParse({ ...rest.data, tasks });
      return state.success ? state.data : null;
    },

    save(input) {
      // Nunca se guarda nada que no pase el esquema.
      const state = ClassroomStateSchema.parse(input);
      const { tasks, ...rest } = state;
      db.exec('BEGIN');
      try {
        clearTasks.run();
        tasks.forEach((task, index) => writeTask.run(task.id, index, JSON.stringify(task)));
        writeValue.run('estado', JSON.stringify(rest));
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },

    getSetting(key) {
      const row = readValue.get(`ajuste:${key}`);
      return row && typeof row['valor'] === 'string' ? row['valor'] : null;
    },

    setSetting(key, value) {
      writeValue.run(`ajuste:${key}`, value);
    },

    settingsWithPrefix(prefix) {
      const full = `ajuste:${prefix}`;
      return readPrefix
        .all(full, full)
        .filter((row) => typeof row['clave'] === 'string' && typeof row['valor'] === 'string')
        .map((row) => ({
          key: String(row['clave']).slice('ajuste:'.length),
          value: String(row['valor']),
        }));
    },

    close() {
      db.close();
    },
  };
}
