import { DatabaseSync } from 'node:sqlite';
import { dropDemoLeftovers } from '../src/core/legacy';
import { ClassroomStateSchema, type ClassroomState } from '../src/core/types';
import {
  ChatSessionSchema,
  MAX_SESSIONS,
  summarize,
  type ChatSession,
  type SessionSummary,
} from '../src/core/history';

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
  deleteSetting(key: string): void;
  /** Los ajustes cuya clave empieza por este prefijo (sin el prefijo de los ajustes). */
  settingsWithPrefix(prefix: string): { key: string; value: string }[];
  /**
   * Guarda una conversación con el profesor. Se queda en el proyecto donde se
   * guardó por primera vez, y de cada proyecto solo las MAX_SESSIONS últimas.
   */
  saveConversation(project: string, session: ChatSession): void;
  /** Las conversaciones de un proyecto, la más reciente primero, sin sus mensajes. */
  listConversations(project: string): SessionSummary[];
  getConversation(project: string, id: string): ChatSession | null;
  /** Borra todas las conversaciones de un proyecto (al jubilar a su profesor). */
  deleteConversations(project: string): void;
  close(): void;
}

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
    CREATE TABLE IF NOT EXISTS conversaciones (
      id TEXT PRIMARY KEY,
      proyecto TEXT NOT NULL,
      actualizada INTEGER NOT NULL,
      datos TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS conversaciones_proyecto ON conversaciones (proyecto, actualizada);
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
  // El proyecto no cambia al actualizarla: una conversación es de donde empezó.
  const writeConversation = db.prepare(`
    INSERT INTO conversaciones (id, proyecto, actualizada, datos) VALUES (?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET actualizada = excluded.actualizada, datos = excluded.datos
  `);
  const pruneConversations = db.prepare(`
    DELETE FROM conversaciones WHERE proyecto = ? AND id NOT IN (
      SELECT id FROM conversaciones WHERE proyecto = ? ORDER BY actualizada DESC LIMIT ?
    )
  `);
  const readConversations = db.prepare(
    'SELECT datos FROM conversaciones WHERE proyecto = ? ORDER BY actualizada DESC',
  );
  const deleteValue = db.prepare('DELETE FROM aula WHERE clave = ?');
  const deleteProjectConversations = db.prepare('DELETE FROM conversaciones WHERE proyecto = ?');
  const readConversation = db.prepare(
    'SELECT datos FROM conversaciones WHERE proyecto = ? AND id = ?',
  );
  /** Una fila que no pasa el esquema se ignora: nunca rompe la lista. */
  const parseConversation = (raw: unknown): ChatSession | null => {
    try {
      const parsed = ChatSessionSchema.safeParse(JSON.parse(String(raw)));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  };

  return {
    load() {
      const row = readValue.get('estado');
      if (!row || typeof row['valor'] !== 'string') return null;
      const rest: unknown = JSON.parse(row['valor']);
      if (typeof rest !== 'object' || rest === null) return null;
      const tasks: unknown[] = readTasks.all().map((t) => JSON.parse(String(t['datos'])));
      // Un aula de cuando había modo demo se limpia antes de validarla.
      const state = ClassroomStateSchema.safeParse(dropDemoLeftovers({ ...rest, tasks }));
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

    deleteSetting(key) {
      deleteValue.run(`ajuste:${key}`);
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

    saveConversation(project, input) {
      const session = ChatSessionSchema.parse(input);
      writeConversation.run(session.id, project, session.updatedAt, JSON.stringify(session));
      pruneConversations.run(project, project, MAX_SESSIONS);
    },

    listConversations(project) {
      return readConversations
        .all(project)
        .map((row) => parseConversation(row['datos']))
        .filter((s): s is ChatSession => s !== null)
        .map(summarize);
    },

    getConversation(project, id) {
      const row = readConversation.get(project, id);
      return row ? parseConversation(row['datos']) : null;
    },

    deleteConversations(project) {
      deleteProjectConversations.run(project);
    },

    close() {
      db.close();
    },
  };
}
