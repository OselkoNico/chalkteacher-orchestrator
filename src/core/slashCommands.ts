import type { RealProvider } from './live';
import type { Effort } from './types';

/**
 * Los comandos con barra del chat del profesor («/clear», «/model»…). Son los
 * del CLI con el que piensa el profesor (Claude Code o Codex), con sus mismos
 * nombres, pero los resuelve la app: el profesor va sin pantalla
 * (`claude -p` y `codex exec`), y ahí los comandos del CLI no existen. Así no
 * gastan ni un token y lo que hacen se ve en la app (el historial, la rueda
 * del profesor, la barra de límites).
 */

/** Lo que hace cada comando; varios nombres pueden hacer lo mismo. */
export const SLASH_ACTIONS = [
  'clear',
  'compact',
  'model',
  'effort',
  'resume',
  'memory',
  'skills',
  'status',
  'usage',
  'help',
] as const;
export type SlashAction = (typeof SLASH_ACTIONS)[number];

export interface SlashCommand {
  /** Sin la barra, como lo escribes. */
  name: string;
  action: SlashAction;
  /** Admite algo detrás (el modelo, el esfuerzo, en qué centrarse al comprimir). */
  takesArgs: boolean;
  /** Otro nombre del mismo comando: funciona, pero no sale en la lista. */
  alias?: true;
}

const cmd = (
  name: string,
  action: SlashAction,
  takesArgs = false,
  alias = false,
): SlashCommand => ({ name, action, takesArgs, ...(alias ? { alias: true as const } : {}) });

/**
 * Los de cada CLI que tienen sentido para el profesor. Los que tocan la
 * terminal, la cuenta o el repositorio (/login, /diff, /init, /review…) se
 * quedan fuera: el profesor solo mira, y eso ya lo hace la app o un alumno.
 */
export const SLASH_COMMANDS: Record<RealProvider, readonly SlashCommand[]> = {
  claude: [
    cmd('clear', 'clear'),
    cmd('reset', 'clear', false, true),
    cmd('new', 'clear', false, true),
    cmd('compact', 'compact', true),
    cmd('context', 'status'),
    cmd('model', 'model', true),
    cmd('effort', 'effort', true),
    cmd('resume', 'resume'),
    cmd('memory', 'memory'),
    cmd('skills', 'skills'),
    cmd('status', 'status'),
    cmd('usage', 'usage'),
    cmd('cost', 'usage', false, true),
    cmd('stats', 'usage', false, true),
    cmd('help', 'help'),
  ],
  codex: [
    cmd('new', 'clear'),
    cmd('clear', 'clear'),
    cmd('compact', 'compact', true),
    cmd('model', 'model', true),
    cmd('resume', 'resume'),
    cmd('memories', 'memory'),
    cmd('memory', 'memory', false, true),
    cmd('skills', 'skills'),
    cmd('status', 'status'),
    cmd('usage', 'usage'),
    cmd('help', 'help'),
  ],
};

export type SlashParse =
  | { kind: 'none' }
  | { kind: 'command'; command: SlashCommand; args: string }
  | { kind: 'unknown'; name: string };

/**
 * «/model sonnet» → el comando y lo que va detrás. Solo cuenta si la barra va
 * al principio y le sigue una palabra: «/src/app.ts no compila» es un mensaje
 * normal para el profesor.
 */
export function parseSlash(text: string, provider: RealProvider): SlashParse {
  const match = /^\/([a-z][\w-]*)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!match?.[1]) return { kind: 'none' };
  const name = match[1].toLowerCase();
  const command = SLASH_COMMANDS[provider].find((c) => c.name === name);
  if (!command) return { kind: 'unknown', name };
  return { kind: 'command', command, args: (match[2] ?? '').trim() };
}

/** Un comando como lo pinta la lista al escribir «/»: «/model [modelo] · Cambia…». */
export interface SlashEntry {
  name: string;
  args: string;
  description: string;
  takesArgs: boolean;
}

/**
 * Los comandos que empiezan por lo escrito, mientras solo hay «/palabra». En
 * cuanto escribes un espacio, la lista se va.
 */
export function matchingCommands<T extends { name: string }>(
  text: string,
  commands: readonly T[],
): T[] {
  const typed = /^\/([\w-]*)$/.exec(text)?.[1];
  if (typed === undefined) return [];
  const lower = typed.toLowerCase();
  return commands.filter((c) => c.name.startsWith(lower));
}

const EFFORT_WORDS: Record<string, Effort> = {
  low: 'baja',
  baja: 'baja',
  bajo: 'baja',
  medium: 'media',
  media: 'media',
  medio: 'media',
  high: 'alta',
  alta: 'alta',
  alto: 'alta',
};

/** «high», «alta» o «alto» → el esfuerzo de la app. */
export function parseEffort(word: string): Effort | null {
  return EFFORT_WORDS[word.trim().toLowerCase()] ?? null;
}

/** El esfuerzo como lo escribe el CLI. */
export const CLI_EFFORT: Record<Effort, string> = { baja: 'low', media: 'medium', alta: 'high' };

/**
 * «/model sonnet high» → el modelo elegido de la lista (por su nombre o su
 * etiqueta, sin mirar mayúsculas) y, si va detrás, el esfuerzo. Codex elige
 * los dos en su /model; en Claude Code el esfuerzo va con /effort, pero
 * aceptarlo aquí no estorba.
 */
export function pickModel(
  args: string,
  options: readonly { value: string; label: string }[],
): { model: string | null; effort: Effort | null; unknownEffort: string | null } {
  const words = args.split(/\s+/).filter(Boolean);
  const wanted = (words[0] ?? '').toLowerCase();
  const found = options.find(
    (o) => o.value.toLowerCase() === wanted || o.label.toLowerCase() === wanted,
  );
  const effortWord = words[1] ?? null;
  const effort = effortWord ? parseEffort(effortWord) : null;
  return {
    model: found?.value ?? null,
    effort,
    unknownEffort: effortWord && !effort ? effortWord : null,
  };
}
