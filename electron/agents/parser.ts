import type { LiveEvent, ToolKind } from '../../src/core/live';
import type { PermissionRequest } from '../../src/core/permissions';
import type { Usage } from '../../src/core/types';
import type { Shell } from '../../src/core/windowsShell';

/**
 * Traductor de la salida de un CLI (una línea JSON cada vez) a los eventos del
 * aula. Cada IA tiene el suyo; el resto de la app no sabe cuál es cuál.
 */
/** Lo que el vigilante mira mientras trabaja: órdenes que empieza y archivos que cambia. */
export type Watched =
  /** shell: con cuál se ejecuta, si se sabe (en Windows hay varios). */
  { kind: 'orden'; command: string; shell?: Shell } | { kind: 'archivo'; path: string };

export interface CliParser {
  /** Lo que hay que vigilar en esta línea (antes de que llegue a ejecutarse, si se puede). */
  watch?(line: unknown): Watched[];
  /** Recibe una línea ya convertida desde JSON y devuelve lo que hay que enseñar. */
  feed(line: unknown): LiveEvent[];
  /** Al cerrar el proceso: si salió bien, el resumen final, el error y los tokens. */
  finish(exitCode: number | null): {
    ok: boolean;
    summary: string | null;
    error: string | null;
    usage: Usage | null;
    /** Sesión del CLI, para seguirla después de un permiso. */
    sessionId: string | null;
    /** Algo que el CLI le negó por falta de permiso, si lo hubo. */
    denied: PermissionRequest | null;
  };
}

/** El id de sesión, solo si tiene forma de id (nada de rutas ni opciones). */
export function sessionId(value: unknown): string | null {
  return typeof value === 'string' && /^[\w-]{8,80}$/.test(value) ? value : null;
}

/** Lee un campo sin fiarse de su tipo: la salida de un CLI puede cambiar. */
export function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

export function text(value: unknown, max = 500): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

export function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** Quita la carpeta de trabajo del principio para que las rutas se lean mejor. */
export function relative(path: string, cwd: string): string {
  // En Windows, con «/»: así las da git, y se comparan con las suyas.
  const same = (p: string) => (/^[A-Za-z]:\\/.test(cwd) ? p.replace(/\\/g, '/') : p);
  const base = same(cwd);
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return same(path).startsWith(prefix) ? same(path).slice(prefix.length) : path;
}

export function tool(tool: ToolKind, target: string, detail = ''): LiveEvent {
  return { kind: 'herramienta', tool, target: target.slice(0, 500), detail: detail.slice(0, 200) };
}
