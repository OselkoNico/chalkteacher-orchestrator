import { z } from 'zod';
import type { LiveEvent } from './live';
import type { Task } from './types';
import { t } from '../i18n';

/**
 * Entregas más claras, sin gastar tokens: todo se deduce de lo que el CLI del
 * alumno ya cuenta (sus herramientas y las órdenes que ejecuta).
 *
 * - Qué pruebas ejecutó de verdad y cómo salieron, para la línea de «Revisar».
 * - En qué fase anda (explorando, implementando, comprobando).
 */

/** Una orden de pruebas que el alumno ejecutó, con cuántas veces y cómo salió la última. */
export const CheckSchema = z.object({
  command: z.string().min(1).max(200),
  runs: z.number().int().min(1),
  /** Cómo salió la última vez. null: el CLI no lo contó. */
  ok: z.boolean().nullable(),
});
export type Check = z.infer<typeof CheckSchema>;

/** Órdenes de pruebas distintas que se guardan por tarea. */
export const MAX_CHECKS = 12;

export const PHASES = ['explorando', 'implementando', 'comprobando'] as const;
export const PhaseSchema = z.enum(PHASES);
export type Phase = z.infer<typeof PhaseSchema>;

export const PHASE_LABELS: Record<Phase, string> = t.labels.phases;

/** Ejecutores de pruebas conocidos, como primera palabra de la orden. */
const TEST_RUNNERS =
  /^(?:vitest|jest|mocha|ava|tap|playwright\s+test|cypress\s+run|pytest|py\.test|rspec|phpunit|pest|ctest|tox|nox)\b/;
/** Gestores con su subcomando de pruebas: npm test, cargo test, go test… */
const TEST_SUBCOMMANDS =
  /^(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test(?::[\w:-]+)?|(?:cargo|go|swift|dotnet|mix|deno|zig\s+build|make|gradle|\.\/gradlew|mvn|\.\/mvnw|sbt|lein|stack|cabal)\s+(?:\S+\s+)*?test\w*|python3?\s+-m\s+(?:pytest|unittest)|node\s+--test|bundle\s+exec\s+(?:rspec|rake\s+test)|rake\s+test|php\s+artisan\s+test)\b/;
/** Otras comprobaciones (no son pruebas, pero también es «comprobando»). */
const OTHER_CHECKS =
  /^(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:lint|typecheck|check|build|format:check)\b|tsc\b|eslint\b|prettier\s+--check|ruff\b|mypy\b|flake8\b|cargo\s+(?:check|clippy|build)\b|go\s+(?:vet|build)\b)/;

/**
 * Los trozos de una orden de terminal, sin envoltorios: `zsh -lc '…'`,
 * `cd carpeta &&`, variables de entorno y `npx`/`bunx` delante.
 */
export function commandParts(command: string): string[] {
  let script = command.trim();
  // Codex envuelve sus órdenes: /bin/zsh -lc 'npm test' (a veces ya sin el shell, solo con comillas).
  const wrapped = /^(?:(?:\S*\/)?(?:ba|z)?sh\s+-l?c\s+)?(['"])([\s\S]*)\1$/.exec(script);
  if (wrapped?.[2]) script = wrapped[2];
  return script
    .split(/&&|\|\||;|\||\n/)
    .map((part) =>
      part
        .trim()
        // Las redirecciones no cambian qué se ejecuta: «npm test 2>&1» es «npm test».
        .replace(/\s*\d*>&\d+/g, '')
        .replace(/\s*(?:\d|&)?>>?\s*\S+/g, '')
        .replace(/^(?:\w+=\S*\s+)+/, '')
        .replace(/^(?:npx|bunx|pnpx|pnpm\s+exec|yarn\s+exec|uv\s+run|poetry\s+run)\s+/, '')
        .trim(),
    )
    .filter((part) => part !== '' && !/^cd\s/.test(part));
}

/** La parte de la orden que ejecuta pruebas, o null si no ejecuta ninguna. */
export function testCommand(command: string): string | null {
  for (const part of commandParts(command)) {
    if (TEST_RUNNERS.test(part) || TEST_SUBCOMMANDS.test(part)) return part.slice(0, 200);
  }
  return null;
}

/**
 * Una ejecución de pruebas con su resultado. Si la salida de las pruebas va a
 * otra orden (`npm test | tail`), el código de salida es el de esa otra: el
 * resultado no se sabe, aunque el CLI diga «bien».
 */
export function testRun(
  command: string,
  ok: boolean | null,
): { command: string; ok: boolean | null } | null {
  const tests = testCommand(command);
  if (!tests) return null;
  const piped = command
    .split(/&&|\|\||;|\n/)
    .some((segment) => testCommand(segment) !== null && /(?<!\|)\|(?!\|)/.test(segment));
  return { command: tests, ok: piped ? null : ok };
}

/** Si la orden comprueba algo: pruebas, tipos, lint o compilar. */
export function isCheckCommand(command: string): boolean {
  return (
    testCommand(command) !== null || commandParts(command).some((part) => OTHER_CHECKS.test(part))
  );
}

/** Apunta una ejecución de pruebas: la misma orden suma una vez y se queda con su último resultado. */
export function recordCheck(
  checks: readonly Check[],
  command: string,
  ok: boolean | null,
): Check[] {
  const found = checks.find((c) => c.command === command);
  if (found) {
    return checks.map((c) => (c === found ? { ...c, runs: c.runs + 1, ok } : c));
  }
  return [...checks, { command, runs: 1, ok }].slice(-MAX_CHECKS);
}

/**
 * Cómo salió una orden de terminal, si el CLI lo contó: Codex lo dice al
 * terminar la orden («bien» o «falló (1)») y Claude Code con un evento aparte.
 */
export function commandOutcome(event: LiveEvent): { command: string; ok: boolean } | null {
  if (event.kind === 'resultado') return { command: event.command, ok: event.ok };
  if (event.kind === 'herramienta' && event.tool === 'Terminal') {
    if (event.detail.startsWith('bien')) return { command: event.target, ok: true };
    if (event.detail.startsWith('falló')) return { command: event.target, ok: false };
  }
  return null;
}

/**
 * La fase del alumno tras una herramienta. Leer o buscar es explorar, pero solo
 * al principio: releer mientras cambia código sigue siendo implementar.
 * Editar es implementar, y pruebas, tipos o lint es comprobar. Volver a editar
 * tras comprobar (arreglar lo que falló) es implementar otra vez.
 */
export function nextPhase(phase: Phase | null, event: LiveEvent): Phase | null {
  if (event.kind !== 'herramienta') return phase;
  switch (event.tool) {
    case 'Leer':
    case 'Buscar':
      return phase ?? 'explorando';
    case 'Editar':
      return 'implementando';
    case 'Terminal':
      return isCheckCommand(event.target) ? 'comprobando' : (phase ?? 'explorando');
    default:
      return phase;
  }
}

/** Plural sencillo: «1 vez», «3 veces». */
function times(n: number): string {
  return t.core.times(n);
}

/**
 * La línea de pruebas de una entrega, en palabras: qué ejecutó y cómo salió la
 * última vez. Sin pruebas, lo dice: es lo primero que conviene saber.
 */
export function checksSummary(checks: readonly Check[]): {
  text: string;
  tone: 'bien' | 'mal' | 'nada';
} {
  if (checks.length === 0) return { text: t.core.noChecks, tone: 'nada' };
  const parts = checks.map((c) => {
    const mark = c.ok === true ? '✓' : c.ok === false ? '✗' : '?';
    const runs = c.runs > 1 ? t.core.lastCounts(times(c.runs)) : '';
    return `${mark} ${c.command}${runs}`;
  });
  const failed = checks.some((c) => c.ok === false);
  // Con alguna sin resultado conocido (su salida iba a otra orden), no se da por buena.
  const unknown = checks.some((c) => c.ok === null);
  const text = t.core.checksRun(parts.join(' · '));
  return { text, tone: failed ? 'mal' : unknown ? 'nada' : 'bien' };
}

/**
 * La fase que se enseña de una tarea en marcha: el alumno la va contando con
 * sus herramientas. Esperando tu
 * permiso o a que pulses «Reanudar» no está en ninguna fase: está parado.
 */
export function taskPhase(task: Task): Phase | null {
  if (task.status !== 'en_marcha') return null;
  if (task.permission?.state === 'pendiente' || task.interruption === 'esperando') return null;
  return task.phase ?? 'explorando';
}

/**
 * Los archivos que cada tarea real tiene cambiados sin aprobar: en marcha o
 * entregada para revisar. Siguen siendo suyos hasta que apruebes (pasa a
 * terminada) o descartes; así otro alumno no los pisa sin que lo sepas.
 */
export function pendingFiles(tasks: readonly Task[]): { taskId: string; files: string[] }[] {
  return tasks
    .filter(
      (t) =>
        !t.discarded &&
        (t.status === 'en_marcha' || t.status === 'en_revision') &&
        t.changes.length > 0,
    )
    .map((t) => ({ taskId: t.id, files: t.changes.map((c) => c.path) }));
}

export function activityWarning(task: Task, now: number, paused: boolean) {
  const phase = taskPhase(task);
  if (!phase || paused) return null;
  if ((task.consecutiveFailures ?? 0) >= 3) return 'failures';
  if (
    task.lastActivityAt != null &&
    now - task.lastActivityAt >= (phase === 'comprobando' ? 45 : 15) * 60000
  )
    return 'inactive';
  return null;
}
