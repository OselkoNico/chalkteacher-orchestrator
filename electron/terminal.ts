import { existsSync } from 'node:fs';
import { spawn, type IPty } from 'node-pty';
import { texts } from './language';

/**
 * Terminales reales, una por alumno: una shell de tu Mac (la tuya, con tu
 * PATH) abierta en la carpeta donde trabaja. Las escribes tú; los alumnos no
 * las usan. Siguen vivas al cambiar de vista y guardan lo último que
 * mostraron, para pintarlo otra vez al volver.
 */

/** Lo que se guarda de cada terminal para repintarla: unos 200 KB. */
export const SCROLLBACK_CHARS = 200_000;

export interface TerminalDeps {
  /** Manda a la ventana lo que escribe la terminal. */
  onData: (id: string, data: string) => void;
  onExit: (id: string) => void;
  shell?: string;
}

/** Tu shell: la de inicio en el Mac y Linux; PowerShell, que siempre está, en Windows. */
export function defaultShell(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'powershell.exe' : (process.env['SHELL'] ?? '/bin/zsh');
}

interface Session {
  pty: IPty;
  cwd: string;
  buffer: string;
}

export function createTerminals(deps: TerminalDeps) {
  const sessions = new Map<string, Session>();
  const shell = deps.shell ?? defaultShell();

  return {
    /**
     * Abre (o reutiliza) la terminal `id` en `cwd`. Devuelve lo que ya
     * mostraba, para que la ventana la repinte igual. Si cambió la carpeta
     * (otra tarea del mismo alumno), empieza una nueva allí.
     */
    open(id: string, cwd: string, cols: number, rows: number): { replay: string; cwd: string } {
      const current = sessions.get(id);
      if (current && current.cwd === cwd) {
        current.pty.resize(cols, rows);
        return { replay: current.buffer, cwd };
      }
      if (current) this.close(id);
      if (!existsSync(cwd)) throw new Error(texts().errors.terminalFolder(cwd));
      const pty = spawn(shell, process.platform === 'win32' ? [] : ['-l'], {
        name: 'xterm-256color',
        cols,
        rows,
        cwd,
        env: { ...process.env, TERM: 'xterm-256color' } as Record<string, string>,
      });
      const session: Session = { pty, cwd, buffer: '' };
      sessions.set(id, session);
      pty.onData((data) => {
        session.buffer = (session.buffer + data).slice(-SCROLLBACK_CHARS);
        deps.onData(id, data);
      });
      pty.onExit(() => {
        // Solo si sigue siendo esta: una terminal sustituida no avisa.
        if (sessions.get(id) !== session) return;
        sessions.delete(id);
        deps.onExit(id);
      });
      return { replay: '', cwd };
    },

    write(id: string, data: string): void {
      sessions.get(id)?.pty.write(data);
    },

    resize(id: string, cols: number, rows: number): void {
      sessions.get(id)?.pty.resize(cols, rows);
    },

    close(id: string): void {
      const session = sessions.get(id);
      if (!session) return;
      sessions.delete(id);
      session.pty.kill();
    },

    /** El pid de cada shell abierta: lo que lances en ella cuelga de él. */
    pids(): number[] {
      return [...sessions.values()].map((session) => session.pty.pid);
    },

    /** Al salir de la app no se queda ninguna shell colgando. */
    closeAll(): void {
      for (const id of [...sessions.keys()]) this.close(id);
    },
  };
}

export type Terminals = ReturnType<typeof createTerminals>;
