import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { salvageClassroom, type SetAside } from '../src/core/salvage';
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
 * Todo se valida con Zod al guardar y al leer. Lo que no se puede leer se
 * aparta en la tabla «apartadas», tal como estaba: nunca se borra en silencio.
 */

/** Sube este número y añade una migración si cambia la forma de las tablas. */
export const SCHEMA_VERSION = 1;

/** Cuántas copias diarias se conservan. */
export const KEEP_BACKUPS = 7;

export interface StoreOptions {
  /** Carpeta de las copias: una al día, antes del primer guardado, y otra antes de apartar algo. */
  backupDir?: string;
  /** Se ha apartado algo dañado: hay que contarlo. `copy` es la copia de antes, si se pudo hacer. */
  onSetAside?: (pieces: SetAside[], copy: string | null) => void;
  now?: () => Date;
}

export interface ClassroomStore {
  load(): ClassroomState | null;
  /** El aula de otro proyecto, guardada como ajuste. Aparta lo dañado igual que `load`. */
  loadSetting(key: string): ClassroomState | null;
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

export function openStore(file: string, options: StoreOptions = {}): ClassroomStore {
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
    CREATE TABLE IF NOT EXISTS apartadas (
      id INTEGER PRIMARY KEY,
      aula TEXT NOT NULL,
      que TEXT NOT NULL,
      fecha INTEGER NOT NULL,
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
  const readTasks = db.prepare('SELECT id, datos FROM tareas ORDER BY posicion');
  const writeAside = db.prepare(
    'INSERT INTO apartadas (aula, que, fecha, datos) VALUES (?, ?, ?, ?)',
  );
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

  const now = options.now ?? (() => new Date());

  const transaction = (work: () => void) => {
    db.exec('BEGIN');
    try {
      work();
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };

  const writeClassroom = ({ tasks, ...rest }: ClassroomState) => {
    clearTasks.run();
    tasks.forEach((task, index) => writeTask.run(task.id, index, JSON.stringify(task)));
    writeValue.run('estado', JSON.stringify(rest));
  };

  /** Copia la base entera. Si no se puede (sin sitio, sin permiso), la app sigue: null. */
  const copyTo = (name: string): string | null => {
    if (!options.backupDir) return null;
    const target = join(options.backupDir, name);
    // Primero a un nombre provisional: una copia a medias no parece una buena.
    const partial = `${target}.tmp`;
    try {
      mkdirSync(options.backupDir, { recursive: true });
      rmSync(partial, { force: true });
      db.prepare('VACUUM INTO ?').run(partial);
      renameSync(partial, target);
      return target;
    } catch (error) {
      try {
        rmSync(partial, { force: true });
      } catch {
        // La carpeta no sirve: no hay nada que limpiar.
      }
      console.error('No se pudo hacer la copia de la pizarra', error);
      return null;
    }
  };

  let lastBackup = '';
  /** Una copia al día, antes de cambiar nada. */
  const dailyBackup = () => {
    if (!options.backupDir) return;
    const today = dayOf(now());
    if (today === lastBackup) return;
    lastBackup = today;
    if (!readValue.get('estado')) return; // Aún no hay nada que copiar.
    try {
      const copies = () =>
        readdirSync(options.backupDir ?? '')
          .filter((name) => DAILY_COPY.test(name))
          .sort();
      mkdirSync(options.backupDir, { recursive: true });
      if (!copies().includes(`chalkteacher-${today}.db`) && !copyTo(`chalkteacher-${today}.db`))
        return;
      for (const old of copies().slice(0, -KEEP_BACKUPS)) rmSync(join(options.backupDir, old));
    } catch (error) {
      console.error('No se pudieron ordenar las copias de la pizarra', error);
    }
  };

  /** Guarda lo dañado tal como estaba y deja el aula sin ello, todo a la vez. */
  const putAside = (room: string, pieces: SetAside[], rewrite: () => void) => {
    const at = now();
    const copy = copyTo(
      `chalkteacher-${dayOf(at)}-antes-de-apartar-${at.toTimeString().slice(0, 8).replaceAll(':', '')}.db`,
    );
    transaction(() => {
      for (const { what, data } of pieces)
        writeAside.run(
          room,
          what,
          at.getTime(),
          typeof data === 'string' ? data : JSON.stringify(data),
        );
      rewrite();
    });
    options.onSetAside?.(pieces, copy);
  };

  return {
    load() {
      const row = readValue.get('estado');
      const rows = readTasks.all();
      if (!row && rows.length === 0) return null;
      const unreadable: SetAside[] = [];
      const read = (what: string, text: string): unknown => {
        try {
          return JSON.parse(text);
        } catch {
          unreadable.push({ what, data: text });
          return undefined;
        }
      };
      const rest = row ? read('aula', String(row['valor'])) : undefined;
      if (rest !== undefined && !isRecord(rest)) unreadable.push({ what: 'aula', data: rest });
      const tasks = rows
        .map((t) => read(String(t['id']), String(t['datos'])))
        .filter((t) => t !== undefined);
      const { state, setAside } = salvageClassroom(
        { ...(isRecord(rest) ? rest : {}), tasks },
        unreadable,
      );
      if (setAside.length > 0) putAside('actual', setAside, () => writeClassroom(state));
      return state;
    },

    loadSetting(key) {
      const text = this.getSetting(key);
      if (!text) return null;
      let saved: unknown;
      try {
        saved = JSON.parse(text);
      } catch {
        saved = text;
      }
      const { state, setAside } = salvageClassroom(saved);
      if (setAside.length > 0)
        putAside(key, setAside, () => writeValue.run(`ajuste:${key}`, JSON.stringify(state)));
      return state;
    },

    save(input) {
      // Nunca se guarda nada que no pase el esquema.
      const state = ClassroomStateSchema.parse(input);
      dailyBackup();
      transaction(() => writeClassroom(state));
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

const DAILY_COPY = /^chalkteacher-\d{4}-\d{2}-\d{2}\.db$/;

/** El día en tu hora, como 2026-12-24. */
function dayOf(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
