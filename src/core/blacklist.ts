/**
 * La lista negra de los alumnos reales y lo que tienen que preguntar antes.
 *
 * Tres respuestas posibles para una orden de terminal o un archivo:
 * - «prohibido»: nunca, ni aunque tú lo apruebes. Ni se ofrece.
 * - «preguntar»: instalar algo o descargar de la red. Se para y te pregunta en
 *   la app (en su sesión, su ficha y el panel; nunca en el chat del profesor).
 * - «libre»: lo demás lo hace solo, dentro de su carpeta.
 *
 * Esto lo decide la app, no el modelo, y se aplica fuera del CLI (en el hook
 * de Claude Code, en el vigilante que para a Codex y antes de ejecutar algo
 * que apruebes). Un alumno que edita este archivo en su carpeta no cambia la
 * app que lo vigila: la versión que manda es la que tú has fusionado.
 *
 * Sin dependencias de Node: se prueba con Vitest y se usa en los dos procesos.
 */

import { stringsFor, t, type Language } from '../i18n';
import { reasonText } from './reasons';
import { programName, windowsCommands, type Shell, type Translated } from './windowsShell';

export type Verdict =
  { kind: 'libre' } | { kind: 'preguntar' | 'prohibido'; reason: string; part: string };

export interface JudgeContext {
  /** Carpeta de trabajo del alumno: lo de fuera no se toca. */
  cwd?: string;
  /** Tu carpeta personal, para entender «~» y $HOME. */
  home?: string;
  /** Los scripts de package.json, para mirar qué hace de verdad `npm run x`. */
  scripts?: Record<string, string>;
  /** Si un programa ya está en node_modules/.bin (entonces `npx x` no descarga nada). */
  localBin?: (name: string) => boolean;
  /**
   * La tarea la hace el profesor: puede crear, cambiar y borrar las skills del
   * proyecto (`.claude/skills/<nombre>/`). Los alumnos solo las leen.
   */
  skillWriter?: boolean;
  /** El shell que ejecuta la orden. Sin decirlo: PowerShell en Windows, y si no, uno de siempre. */
  shell?: Shell;
}

const LIBRE: Verdict = { kind: 'libre' };

// ---------------------------------------------------------------------------
// Partir una orden en órdenes simples
// ---------------------------------------------------------------------------

/**
 * Parte una línea de shell en órdenes simples (cada una, sus palabras ya sin
 * comillas). Separa por ; && || | & saltos de línea y paréntesis, y saca
 * también lo que va dentro de $(…), `…` y <(…). No es un shell completo: ante
 * la duda corta de más, que para vigilar es lo seguro.
 */
export function splitCommand(command: string): string[][] {
  const out: string[][] = [];
  for (const inner of substitutions(command)) out.push(...splitCommand(inner));

  let words: string[] = [];
  let word = '';
  let hasWord = false;
  let quote: '"' | "'" | null = null;
  let redirect: '>' | '<' | '<<' | null = null;
  const redirects: string[][] = [];
  const endWord = () => {
    if (hasWord && redirect === '<<') redirects.push(['<<', '']);
    else if (hasWord && redirect) redirects.push([redirect, word]);
    else if (hasWord) words.push(word);
    if (hasWord) redirect = null;
    word = '';
    hasWord = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length > 0) out.push(words);
    words = [];
  };

  for (let i = 0; i < command.length; i += 1) {
    const c = command[i] ?? '';
    if (quote === "'") {
      if (c === "'") quote = null;
      else word += c;
      continue;
    }
    if (quote === '"') {
      if (c === '"') quote = null;
      else if (c === '\\' && i + 1 < command.length) word += command[++i];
      else word += c;
      continue;
    }
    if (c === '$' && command[i + 1] === "'") {
      // Comillas con escapes: aquí una comilla escapada no cierra. Si lleva
      // escapes, se queda el $: no se sabe qué dice.
      let end = i + 2;
      while (end < command.length && command[end] !== "'") end += command[end] === '\\' ? 2 : 1;
      const text = command.slice(i + 2, end);
      word += text.includes('\\') ? `$${text}` : text;
      hasWord = true;
      i = end;
    } else if (c === "'" || c === '"') {
      quote = c;
      hasWord = true;
    } else if (c === '\\' && i + 1 < command.length) {
      const next = command[++i] ?? '';
      if (next !== '\n') {
        word += next;
        hasWord = true;
      }
    } else if (c === '>' || c === '<') {
      // Redirección: el archivo de destino se mira aparte, como la orden «>».
      if (hasWord && /^\d+$/.test(word)) {
        word = ''; // El 2 de 2>: número de salida, no una palabra.
        hasWord = false;
      }
      endWord();
      if (c === '<' && command[i + 1] === '<') {
        // << y <<<: lo que sigue es texto, no un archivo.
        while (command[i + 1] === '<' || command[i + 1] === '-') i += 1;
        redirect = '<<';
        continue;
      }
      const writes = c === '>' || command[i + 1] === '>'; // <> también escribe.
      while (command[i + 1] === '>' || command[i + 1] === '|') i += 1;
      redirect = writes ? '>' : '<';
      if (command[i + 1] === '&') {
        // 2>&1: duplicar una salida, sin archivo. En cambio, >&archivo sí escribe.
        i += 1;
        const from = i;
        while (/[\d-]/.test(command[i + 1] ?? '')) i += 1;
        if (i > from) redirect = null;
      }
    } else if (/[;&|\n()`]/.test(c)) {
      endCommand();
    } else if (/\s/.test(c)) {
      endWord();
    } else if (c === '#' && !hasWord) {
      // Comentario hasta el final de la línea.
      while (i + 1 < command.length && command[i + 1] !== '\n') i += 1;
    } else {
      word += c;
      hasWord = true;
    }
  }
  endCommand();
  return [...out, ...redirects];
}

/** Lo de dentro de cada $(…), <(…), >(…) y `…`, para mirarlo también. */
function substitutions(command: string): string[] {
  const found: string[] = [];
  for (let i = 0; i < command.length; i += 1) {
    const c = command[i];
    const next = command[i + 1];
    if ((c === '$' || c === '<' || c === '>') && next === '(') {
      let depth = 1;
      let j = i + 2;
      for (; j < command.length && depth > 0; j += 1) {
        if (command[j] === '(') depth += 1;
        if (command[j] === ')') depth -= 1;
      }
      found.push(command.slice(i + 2, j - 1));
      i = j - 1;
    } else if (c === '`') {
      const end = command.indexOf('`', i + 1);
      if (end === -1) break;
      found.push(command.slice(i + 1, end));
      i = end;
    }
  }
  return found;
}

/** Un programa que solo envuelve a otro, y sus opciones que llevan un valor detrás. */
interface Wrapper {
  short: string;
  long?: string[];
}
/** Programas que solo envuelven a otro: se mira el de dentro. */
const WRAPPERS: Record<string, Wrapper> = {
  env: { short: 'uCPS', long: ['--unset', '--chdir', '--split-string'] },
  command: { short: '' },
  builtin: { short: '' },
  exec: { short: 'a' },
  nohup: { short: '' },
  time: { short: 'fo', long: ['--format', '--output'] },
  nice: { short: 'n', long: ['--adjustment'] },
  stdbuf: { short: 'ioe', long: ['--input', '--output', '--error'] },
  caffeinate: { short: 'tw' },
  timeout: { short: 'sk', long: ['--signal', '--kill-after'] },
  xargs: {
    short: 'adEIJLnPRSs',
    long: ['--arg-file', '--delimiter', '--max-args', '--max-lines', '--max-procs', '--max-chars'],
  },
};
/** Palabras del shell que van delante de una orden (`if`, `then`, `do`…). */
const KEYWORDS = new Set([
  'if',
  'then',
  'elif',
  'else',
  'while',
  'until',
  'do',
  '!',
  '{',
  '}',
  'coproc',
]);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;

function base(program: string): string {
  return program.split('/').pop() ?? program;
}

interface Unwrapped {
  /** La orden de dentro. */
  words: string[];
  /** Las variables que se le ponen delante (`A=1`). */
  env: string[];
  /** Si iba dentro de otro programa o de una construcción del shell. */
  wrapped: boolean;
}

/** Quita variables (`A=1 cmd`), palabras del shell y envoltorios (`env`, `timeout 10`…). */
function peel(words: string[]): Unwrapped {
  let rest = words;
  const env: string[] = [];
  let wrapped = false;
  while (rest.length > 0) {
    const first = rest[0] ?? '';
    if (ASSIGNMENT.test(first)) {
      env.push(first);
      rest = rest.slice(1);
      continue;
    }
    const wrapper = Object.hasOwn(WRAPPERS, base(first)) ? WRAPPERS[base(first)] : undefined;
    if (wrapper) {
      rest = skipOptions(rest.slice(1), wrapper);
      if (base(first) === 'timeout') rest = rest.slice(1); // La duración.
    } else if (KEYWORDS.has(first)) {
      rest = rest.slice(1);
    } else if (first === 'function') {
      rest = rest.slice(2); // Y su nombre.
    } else {
      break;
    }
    wrapped = true;
  }
  return { words: rest, env, wrapped };
}

/** Salta las opciones de un envoltorio, con el valor de las que lo llevan aparte. */
function skipOptions(words: string[], wrapper: Wrapper): string[] {
  let i = 0;
  for (; words[i]?.startsWith('-'); i += 1) {
    const option = words[i] ?? '';
    if (option === '--') return words.slice(i + 1);
    if (option.startsWith('--')) {
      if (wrapper.long?.includes(option)) i += 1;
      continue;
    }
    const at = [...option.slice(1)].findIndex((letter) => wrapper.short.includes(letter));
    if (at !== -1 && at === option.length - 2) i += 1;
  }
  return words.slice(i);
}

function unwrap(words: string[]): string[] {
  return peel(words).words;
}

/** `env -S "orden"`: la orden va entera en una sola palabra. */
function splitString(words: string[]): string | null {
  const at = words.findIndex((w) => base(w) === 'env');
  if (at === -1) return null;
  for (let i = at + 1; words[i]?.startsWith('-') || ASSIGNMENT.test(words[i] ?? ''); i += 1) {
    const match = /^(?:-[a-zA-Z0]*S|--split-string=?)(.*)$/s.exec(words[i] ?? '');
    if (match) return [match[1], ...words.slice(i + 1)].join(' ').trim();
  }
  return null;
}

/** Variables sin peligro delante de una orden: idioma, colores, quién firma… */
const HARMLESS_ENV =
  /^(LANG|LC_\w+|TZ|NO_COLOR|FORCE_COLOR|CLICOLOR|TERM|CI)=|^(GIT_)?(PAGER|EDITOR)=(cat|true|:)?$|^GIT_(TERMINAL_PROMPT|OPTIONAL_LOCKS|ADVICE)=\d*$|^GIT_(AUTHOR|COMMITTER)_(NAME|EMAIL|DATE)=/;
/** Variables que cambian qué programas o qué configuración usa la orden que va detrás. */
const RISKY_ENV =
  /^(GIT_\w+|LD_\w+|DYLD_\w+|PATH|CDPATH|HOME|XDG_CONFIG_HOME|PAGER|EDITOR|VISUAL|SHELL|ENV|BASH_ENV|ZDOTDIR|IFS|RIPGREP_CONFIG_PATH)\+?=/;

function riskyEnv(env: readonly string[]): boolean {
  return env.some((assignment) => RISKY_ENV.test(assignment) && !HARMLESS_ENV.test(assignment));
}

// ---------------------------------------------------------------------------
// Juzgar
// ---------------------------------------------------------------------------

const EXPORTS = new Set(['export', 'declare', 'typeset', 'readonly', 'local']);

/** Lo que dice la lista negra de una orden de terminal completa. */
export function judgeCommand(command: string, context: JudgeContext = {}, depth = 0): Verdict {
  const shell = shellOf(context);
  if (shell !== 'posix') return judgeWindows(command, shell, context, depth);
  const whole = wholeLine(command);
  if (whole) return { kind: 'prohibido', reason: whole, part: command.slice(0, 300) };

  let ask: Verdict = background(command)
    ? {
        kind: 'preguntar',
        reason: 'deja un proceso corriendo en segundo plano',
        part: command.slice(0, 300),
      }
    : LIBRE;
  for (const words of splitCommand(command)) {
    const inside = peel(words);
    const packed = splitString(words);
    const exported = EXPORTS.has(inside.words[0] ?? '') ? inside.words.slice(1) : [];
    const verdicts = [
      judgeWords(inside.words, context, depth),
      packed === null || depth > 4 ? LIBRE : judgeCommand(packed, context, depth + 1),
      riskyEnv([...inside.env, ...exported])
        ? ({
            kind: 'preguntar',
            reason: 'cambia qué programas o qué configuración usa la orden',
            part: words.join(' ').slice(0, 300),
          } satisfies Verdict)
        : LIBRE,
    ];
    for (const verdict of verdicts) {
      if (verdict.kind === 'prohibido') return verdict;
      if (verdict.kind === 'preguntar' && ask.kind === 'libre') ask = verdict;
    }
  }
  return ask;
}

function shellOf(context: JudgeContext): Shell {
  return context.shell ?? (onWindows(context) ? 'powershell' : 'posix');
}

/** Órdenes que escriben, borran o mueven: sin saber dónde, se pregunta. */
const WRITERS = new Set(['>', 'rm', 'mv', 'cp', 'ln', 'chmod']);

/** Lo mismo para PowerShell y cmd: se traduce cada orden y se juzga con las reglas de siempre. */
function judgeWindows(
  command: string,
  shell: 'powershell' | 'cmd',
  context: JudgeContext,
  depth: number,
): Verdict {
  const line = command.slice(0, 300);
  if (runsDownload(command))
    return { kind: 'prohibido', reason: 'ejecuta un programa descargado sin verlo', part: line };
  const { commands, background: leaves } = windowsCommands(command, shell);
  let ask: Verdict = leaves
    ? { kind: 'preguntar', reason: 'deja un proceso corriendo en segundo plano', part: line }
    : LIBRE;
  for (const one of commands) {
    for (const verdict of judgeTranslated(one, context, depth)) {
      if (verdict.kind === 'libre') continue;
      const shown = { ...verdict, part: one.script ? verdict.part : one.shown.slice(0, 300) };
      if (verdict.kind === 'prohibido') return shown;
      if (ask.kind === 'libre') ask = shown;
    }
  }
  return ask;
}

function judgeTranslated(one: Translated, context: JudgeContext, depth: number): Verdict[] {
  const part = one.shown;
  const ask = (reason: string): Verdict => ({ kind: 'preguntar', reason, part });
  const no = (reason: string): Verdict => ({ kind: 'prohibido', reason, part });
  if (one.script) {
    if (depth > 4) return [no('demasiados shells anidados')];
    return [judgeCommand(one.script.text, { ...context, shell: one.script.shell }, depth + 1)];
  }
  if (one.why === 'entorno') {
    const risky = one.words.length === 0 || riskyEnv(one.words);
    return [risky ? ask('cambia qué programas o qué configuración usa la orden') : LIBRE];
  }
  const [program = '', ...args] = one.words;
  const verdicts: Verdict[] = [];
  let words = one.words;
  if (WRITERS.has(program) && args.some(unknowable)) {
    verdicts.push(ask('escribe o borra en una ruta que no se sabe cuál es'));
    words = [program, ...args.filter((a) => !unknowable(a))];
  }
  if (words.length > 1 || !WRITERS.has(program)) verdicts.push(judgeWords(words, context, depth));
  switch (one.why) {
    case 'segundo plano':
      return [...verdicts, ask('deja un proceso corriendo en segundo plano')];
    case 'muchos':
      return [...verdicts, ask('borra o ejecuta sobre muchos archivos de golpe')];
    case 'no se ve':
      return [...verdicts, ask('ejecuta algo que no se puede ver antes')];
    case 'otro sistema':
      return [...verdicts, ask('trabaja en otro sistema (WSL), fuera de su sandbox')];
    case 'escondida':
      return [...verdicts, no('esconde la orden que ejecuta')];
    default:
      return verdicts;
  }
}

/** Una ruta que depende de una variable, salvo que ya empiece fuera (`C:\Windows\$x`). */
function unknowable(path: string): boolean {
  return path.includes('$') && !/^([~\\/]|[A-Za-z]:)/.test(path);
}

/** `iwr … | iex` y sus variantes: lo descargado se ejecuta sin que nadie lo vea. */
function runsDownload(command: string): boolean {
  const fetches =
    /\b(iwr|irm|curl(\.exe)?|wget|invoke-(webrequest|restmethod)|downloadstring|getstringasync)\b/i;
  return (
    fetches.test(command) &&
    (/(^|[^\w-])(iex|invoke-expression)\b/i.test(command) ||
      /\|\s*&?\s*["']?(\S*[\\/])?(powershell|pwsh|cmd|bash|sh|python3?|node|perl|ruby)(\.exe)?\b/i.test(
        command,
      ))
  );
}

/** Lo que solo se ve mirando la línea entera (tuberías hacia un shell, bombas…). */
function wholeLine(command: string): string | null {
  if (/\b(curl|wget)\b[^;&\n]*\|\s*(sudo\s+)?(\S*\/)?(ba|z|da|k)?sh\b/.test(command))
    return 'ejecuta un programa descargado sin verlo';
  if (/\b(curl|wget)\b[^;&\n]*\|\s*(\S*\/)?(python3?|node|perl|ruby)\b/.test(command))
    return 'ejecuta un programa descargado sin verlo';
  if (/:\(\)\s*\{.*\};\s*:/.test(command)) return 'es una bomba de procesos';
  return null;
}

/** Un `&` suelto deja el proceso corriendo cuando el alumno ya ha seguido. */
function background(command: string): boolean {
  const unquoted = command.replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, '');
  return /(?<![&>|<])&(?![&>])/.test(unquoted);
}

function judgeWords(words: string[], context: JudgeContext, depth: number): Verdict {
  const program = base(words[0] ?? '');
  const args = words.slice(1);
  const part = words.join(' ').slice(0, 300);
  const no = (reason: string): Verdict => ({ kind: 'prohibido', reason, part });
  const ask = (reason: string): Verdict => ({ kind: 'preguntar', reason, part });
  if (!program) return LIBRE;

  // Lo que toca credenciales o la configuración de las IAs, venga en la orden que venga.
  for (const word of words) {
    // Leer una skill del proyecto con cat, head, grep…: sí; escribir en ella, solo el profesor.
    if (READ_ONLY.has(program) && program !== 'sort' && projectSkill(word, context)) continue;
    if (context.skillWriter && projectSkill(word, context)) continue;
    const secret = secretPath(word, context);
    if (secret) return no(secret);
  }
  // Un shell o eval con un guion dentro: se mira el guion.
  if (SHELLS.has(program) || program === 'eval') {
    const script = program === 'eval' ? args.join(' ') : afterFlag(args, '-c');
    if (script !== null) {
      if (depth > 4) return no('demasiados shells anidados');
      return judgeCommand(script, context, depth + 1);
    }
  }

  switch (program) {
    case '>':
      return args[0] === '/dev/null' || insideCwd(args[0] ?? '', context)
        ? LIBRE
        : no(`escribe fuera de su carpeta (${(args[0] ?? '').slice(0, 80)})`);
    case '<':
      return place(args[0] ?? '', context) === 'fuera' ? ask(OUTSIDE_READ) : LIBRE;
    case 'cd':
    case 'pushd':
      // Desde otra carpeta, las rutas que parecen suyas ya no lo son.
      return args.some((a) => a !== '-P' && a !== '-L' && place(a, context) !== 'dentro') ||
        (program === 'cd' && args.length === 0)
        ? ask(OUTSIDE_READ)
        : LIBRE;
    case 'sudo':
    case 'su':
    case 'doas':
    case 'pkexec':
      return no('pide ser administrador');
    case 'mkfs':
    case 'diskutil':
    case 'fdisk':
    case 'shutdown':
    case 'reboot':
    case 'halt':
    case 'launchctl':
    case 'systemctl':
    case 'crontab':
    case 'csrutil':
    case 'nvram':
    case 'spctl':
    case 'osascript':
      return no('toca el disco, el sistema o lo que se arranca solo');
    case 'dd':
      return no('escribe directamente en discos');
    case 'ssh':
    case 'scp':
    case 'sftp':
    case 'ftp':
    case 'telnet':
    case 'nc':
    case 'ncat':
    case 'netcat':
    case 'socat':
      return no('se conecta a otras máquinas');
    case 'security':
      return no('toca tu llavero');
    case 'defaults':
      return args[0] === 'read' ? LIBRE : no('cambia preferencias del sistema');
    case 'rm': {
      const outside = outsideTargets(program, args, context, part);
      if (outside.kind !== 'libre') return outside;
      return massDelete(args, context) ? ask('borra carpetas enteras') : LIBRE;
    }
    case 'find':
      if (args.some((a) => /^-(delete|exec|execdir|ok|okdir)$/.test(a)))
        return ask('borra o ejecuta sobre muchos archivos de golpe');
      break;
    case 'rmdir':
    case 'chmod':
    case 'chown':
    case 'mv':
    case 'cp':
    case 'ln':
    case 'truncate':
    case 'tee':
      return outsideTargets(program, args, context, part);
    case 'kill':
    case 'killall':
    case 'pkill':
      return args.includes('-1') || args.includes('--1')
        ? no('mataría todos tus programas')
        : LIBRE;
    case 'git':
      return judgeGit(args, part, context);
    case 'gh':
      return judgeGh(args, part);
    case 'curl':
    case 'wget':
      return ask('descarga de internet');
    case 'npx':
    case 'pnpx':
    case 'bunx': {
      const name = args.find((a) => !a.startsWith('-'));
      return name && context.localBin?.(name) ? LIBRE : ask('descarga y ejecuta un paquete');
    }
  }
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(program))
    return judgePackageManager(program, args, context, depth, part);
  if (installOf(program, args)) return ask('instala dependencias o programas');
  if (server(program, args))
    return ask('abre un servidor o un puerto (podría chocar con los tuyos)');
  if (readPaths(program, args)?.some((path) => place(path, context) === 'fuera'))
    return ask(OUTSIDE_READ);
  return LIBRE;
}

const OUTSIDE_READ = 'quiere leer fuera de su carpeta';

/** Nombres que un comodín no debe alcanzar sin que nadie lo vea. */
const SECRET_NAMES = [
  ...['.env', '.env.local', '.env.production', '.env.development', '.env.test'],
  ...['.npmrc', '.netrc', '.pypirc', '.git-credentials', '.claude.json'],
  ...['.ssh', '.aws', '.gnupg', '.kube', '.docker', '.config', '.claude', '.codex'],
  ...['id_rsa', 'id_ed25519', 'id_ecdsa'],
];

/**
 * Dónde cae una ruta que se va a leer. «no se sabe» es lo que depende de una
 * variable o de un comodín que podría alcanzar un secreto: no se aprueba solo,
 * pero tampoco se da por malo.
 */
function place(original: string, given: JudgeContext): 'dentro' | 'fuera' | 'no se sabe' {
  const [path, context] = sameRoot(original, given);
  if (path === '/dev/null' || path === '/dev/stdin') return 'dentro';
  if (/^(~|\$HOME|\$\{HOME\})/.test(path)) return 'fuera';
  const cwd = context.cwd?.replace(/\/$/, '');
  // Una relativa con «..» puede seguir dentro: se resuelve desde su carpeta.
  const full =
    cwd && !path.startsWith('/') && path.split('/').includes('..')
      ? normalize(`${cwd}/${path}`)
      : path;
  if (!full.includes('$') && !insideCwd(full, context)) return 'fuera';
  if (full.includes('$') || reachesSecret(full)) return 'no se sabe';
  return 'dentro';
}

/** Si un comodín (`.e*`, `{a,.env}`) podría dar con un archivo de secretos. */
function reachesSecret(path: string): boolean {
  if (!/[*?[{]/.test(path)) return false;
  if (path.includes('{') && /[{,/]\.|^\.(?!\/)|[{,]\//.test(path)) return true;
  return path.split('/').some((part) => {
    if (!/[*?[]/.test(part) || !/^(\.|i)/i.test(part)) return false;
    if (part.includes('[')) return part.startsWith('.');
    // `*` y `?` a mano: sin expresiones regulares hechas con texto ajeno.
    return SECRET_NAMES.some((name) => globMatches(part.toLowerCase(), name));
  });
}

function globMatches(glob: string, name: string): boolean {
  if (glob === '') return name === '';
  if (glob[0] === '*') {
    const rest = glob.replace(/^\*+/, '');
    for (let i = 0; i <= name.length; i += 1) if (globMatches(rest, name.slice(i))) return true;
    return false;
  }
  return (
    name !== '' &&
    (glob[0] === '?' || glob[0] === name[0]) &&
    globMatches(glob.slice(1), name.slice(1))
  );
}

/** Programas que enseñan lo que hay en los archivos o carpetas que se les pasan. */
const READERS = new Set([
  ...['cat', 'tac', 'nl', 'head', 'tail', 'less', 'more', 'wc', 'ls', 'tree', 'du'],
  ...['file', 'stat', 'diff', 'cmp', 'sort', 'uniq', 'cut', 'strings', 'xxd', 'od', 'hexdump'],
  ...['shasum', 'sha1sum', 'sha256sum', 'md5', 'md5sum', 'base64', 'grep', 'egrep', 'rg', 'jq'],
  'find',
]);
/** Los que llevan delante un patrón, que no es una ruta, y sus opciones con valor. */
const PATTERN_FIRST: Record<string, { values: string; pattern: string; file: string }> = {
  grep: { values: 'ABCmdD', pattern: 'e', file: 'f' },
  egrep: { values: 'ABCmdD', pattern: 'e', file: 'f' },
  rg: { values: 'ABCEMTdgjmt', pattern: 'er', file: 'f' },
  jq: { values: '', pattern: '', file: 'f' },
};
/** Opciones largas de grep, rg y jq que no leen, ejecutan ni cambian cuál es el patrón. */
const PATTERN_LONG =
  /^--((no-)?(color|colour|heading|filename|messages|ignore|ignore-case|line-number|line-buffered)|(files-with(out)?-match(es)?|count|count-matches|only-matching|word-regexp|line-regexp|invert-match|with-filename|recursive|fixed-strings|extended-regexp|perl-regexp|basic-regexp|quiet|silent|hidden|smart-case|case-sensitive|multiline|column|pcre2|json|stats|trim|vimgrep|null|text|follow|byte-offset|compact-output|raw-output|join-output|slurp|null-input|sort-keys|exit-status|tab|ascii-output|monochrome-output|color-output)|(include|exclude|exclude-dir|glob|iglob|type|type-not|context|after-context|before-context|max-count|max-depth|max-columns|sort|sortr|color|colour|threads|indent|binary-files)=.*)$/;

/** Las rutas que lee un programa de consulta, o null si no es uno de ellos. */
function readPaths(program: string, args: string[]): string[] | null {
  if (!READERS.has(program)) return null;
  if (program === 'find') return findPaths(args);
  const spec = PATTERN_FIRST[program];
  const paths: string[] = [];
  // Con una opción larga desconocida no se sabe cuál es el patrón: se mira todo.
  let patternSeen =
    !spec || args.some((a) => a.startsWith('--') && a !== '--' && !PATTERN_LONG.test(a));
  let options = true;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (options && arg === '--') {
      options = false;
    } else if (options && arg.startsWith('--')) {
      const value = arg.indexOf('=');
      if (value !== -1) paths.push(arg.slice(value + 1));
    } else if (options && arg.startsWith('-') && arg.length > 1) {
      const letters = [...arg.slice(1)];
      const at = spec
        ? letters.findIndex((l) => `${spec.values}${spec.pattern}${spec.file}`.includes(l))
        : -1;
      const letter = letters[at] ?? '';
      if (spec && at !== -1) {
        const attached = letters.slice(at + 1).join('');
        const value = attached || (args[(i += 1)] ?? '');
        if (!spec.pattern.includes(letter)) paths.push(value);
        if (letter === 'e' || letter === 'f') patternSeen = true;
      } else {
        // Una ruta pegada a la opción (`-f/otra/carpeta`).
        const start = arg.search(/[/~$]/);
        if (start !== -1) paths.push(arg.slice(start));
      }
    } else if (!patternSeen) {
      patternSeen = true;
    } else if (!((program === 'cut' || program === 'sort') && /^[/$~]$/.test(arg))) {
      paths.push(arg); // En cut y sort, «/» suelto es el separador (`cut -d /`).
    }
  }
  return paths;
}

/** En find, las rutas van antes de la primera condición; algunas condiciones llevan otra. */
function findPaths(args: string[]): string[] {
  const paths: string[] = [];
  let i = 0;
  for (; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (/^-[HLPEXdsx]+$/.test(arg)) continue;
    if (arg === '-f') continue;
    if (arg.startsWith('-') || arg === '!') break;
    paths.push(arg);
  }
  for (; i < args.length; i += 1) {
    if (/^-(newer\w*|[ac]newer|samefile|files0-from)$/.test(args[i] ?? ''))
      paths.push(args[i + 1] ?? '');
  }
  return paths;
}

/** El argumento que va detrás de una opción (`bash -c "…"`), o null. */
function afterFlag(args: string[], flag: string): string | null {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (arg === flag || (/^-[a-z]+$/.test(arg) && arg.includes(flag.slice(1)))) {
      return args[i + 1] ?? null;
    }
  }
  return null;
}

/**
 * En Windows (la carpeta de la tarea empieza por una unidad, `C:\\`), las rutas
 * se miran como `/C:/Users/…`: así valen las mismas reglas que en el Mac. En los
 * demás sistemas no se toca nada: allí `\\` puede ser parte de un nombre.
 */
function sameRoot(path: string, context: JudgeContext): [string, JudgeContext] {
  const { cwd } = context;
  if (!cwd || !onWindows(context)) return [path, context];
  const base = fromWindows(cwd);
  if (path === '/dev/null' || path === '/dev/stdin') return [path, { ...context, cwd: base }];
  // Tu carpeta temporal, también con su nombre corto (`C:\\Users\\RUNNER~1\\AppData\\Local\\Temp`).
  const temp = /^\/[A-Z]:\/Users\/[^/]+\/AppData\/Local\/Temp(\/.*)?$/i.exec(fromWindows(path));
  const own = `${fromWindows(path)}/`.toLowerCase().startsWith(`${base}/`.toLowerCase());
  if (temp && !own && !/~\d|(^|\/)\.\.(\/|$)/.test(temp[1] ?? ''))
    return [`/tmp${temp[1] ?? ''}`, { ...context, cwd: base }];
  // El registro, los certificados…: `HKLM:\\Software`, `Registry::HKEY_USERS`.
  if (/^[A-Za-z]\w+:(\\|\/(?!\/)|$)|^[A-Za-z][\w.\\]*::[\\/A-Za-z]/.test(path))
    return ['/?', { ...context, cwd: base }];
  let full = fromWindows(path);
  // `/c/Users/…` es como lo escribe Git Bash; `\\Windows`, la raíz de la misma unidad.
  if (context.shell === 'posix')
    full = full.replace(
      /^\/([A-Za-z])(?=\/|$)/,
      (_all, drive: string) => `/${drive.toUpperCase()}:`,
    );
  if (/^\/(?!\/|[A-Za-z]:|\?)/.test(full) && !/^\/tmp(\/|$)/.test(full))
    full = `${base.slice(0, 3)}${full}`;
  // Windows no distingue mayúsculas.
  if (`${full}/`.toLowerCase().startsWith(`${base}/`.toLowerCase()))
    full = `${base}${full.slice(base.length)}`;
  const below = full.startsWith(`${base}/`) ? full.slice(base.length) : full;
  // Un nombre corto (`GIT~1`) puede ser cualquier carpeta, y `.. ` puede ser `..`: no se sabe.
  if (/~\d|(^|\/)(?!\.{1,2}(\/|$))[. ]+(\/|$)/.test(below))
    return ['/?', { ...context, cwd: base }];
  return [full, { ...context, cwd: base }];
}

function onWindows({ cwd }: JudgeContext): boolean {
  return !!cwd && /^\/?[A-Za-z]:[\\/]/.test(cwd);
}

function fromWindows(path: string): string {
  return (
    path
      .replace(/\\/g, '/')
      .replace(/^\/?([A-Za-z]):/, (_all, drive: string) => `/${drive.toUpperCase()}:`)
      // Windows se salta los puntos y espacios del final, y `.git::$DATA` es `.git`.
      .replace(/([^/:]):[^/]*(?=\/|$)/g, (all, before: string, at: number) =>
        at === 1 ? all : before,
      )
      .replace(/([^/. ])[. ]+(?=\/|$)/g, '$1')
      .replace(/\/$/, '')
  );
}

/** Rutas con credenciales o con la configuración que da permisos a las IAs. */
export function secretPath(word: string, given: JudgeContext = {}): string | null {
  const [path, context] = sameRoot(word, given);
  const full = path.replace(/\\/g, '/');
  // Dentro de su carpeta se mira solo lo que hay por debajo: las carpetas de las
  // tareas viven en los datos de Chalkteacher, y eso no las hace secretas.
  const cwd = context.cwd?.replace(/\/$/, '');
  const inside = cwd !== undefined && `${normalize(full)}/`.startsWith(`${cwd}/`);
  const w = inside && full.startsWith('/') ? normalize(full).slice(cwd.length) : full;
  if (/(^|\/)\.(ssh|aws|gnupg|kube|docker)(\/|$)/i.test(w)) return 'toca tus credenciales';
  if (/(^|\/)(\.npmrc|\.netrc|\.pypirc|\.git-credentials|id_(rsa|ed25519|ecdsa)\w*)$/i.test(w))
    return 'toca tus credenciales';
  if (/(^|\/)\.config\/(gh|gcloud)(\/|$)|Library\/Keychains/i.test(w))
    return 'toca tus credenciales';
  if (/(^|\/)\.(claude|codex)(\/|\.json$)|(^|\/)\.claude\.json$/i.test(w))
    return 'toca la configuración o la sesión de las IAs';
  if (/(^|\/)\.env(\.[\w.-]+)?$/i.test(w) && !/\.(example|sample|template|dist)$/i.test(w))
    return 'abre secretos del proyecto (.env)';
  if (/AppData\/Roaming\/(GitHub CLI|gcloud)(\/|$)/i.test(w)) return 'toca tus credenciales';
  if (/AppData\/(Roaming|Local)\/Microsoft\/(Credentials|Protect|Vault)(\/|$)/i.test(w))
    return 'toca tus credenciales';
  if (/(Application Support|AppData\/Roaming|\.config)\/chalkteacher/i.test(w))
    return 'toca los datos de Chalkteacher';
  return null;
}

/** Borrar, mover o cambiar permisos solo dentro de su carpeta. */
function outsideTargets(
  program: string,
  args: string[],
  context: JudgeContext,
  part: string,
): Verdict {
  const targets = args.filter((a) => !a.startsWith('-'));
  // En chmod/chown el primero es el modo o el dueño, no una ruta.
  const paths = program === 'chmod' || program === 'chown' ? targets.slice(1) : targets;
  for (const path of paths) {
    if (!insideCwd(path, context)) {
      return {
        kind: 'prohibido',
        reason: `${program} fuera de su carpeta (${path.slice(0, 80)})`,
        part,
      };
    }
  }
  return LIBRE;
}

/**
 * Si una ruta queda dentro de la carpeta del alumno. Las relativas sin «..»
 * sí; «~», $HOME, «..» y las absolutas de fuera, no. Sin carpeta conocida,
 * solo se admiten las relativas.
 */
export function insideCwd(original: string, given: JudgeContext): boolean {
  const [path, context] = sameRoot(original, given);
  if (path === '' || path === '.' || path === './') return true;
  if (/^(~|\$HOME|\$\{HOME\})/.test(path)) return false;
  if (path.includes('$')) return false; // Variables: no se sabe adónde apuntan.
  const parts = path.split('/');
  if (parts.includes('..')) {
    if (!context.cwd || !path.startsWith('/')) return false;
  }
  if (!path.startsWith('/')) return true;
  // La carpeta temporal también vale: los CLI la usan para sus borradores.
  if (/^\/(private\/)?(tmp|var\/folders)\//.test(normalize(path) + '/') && !parts.includes('..'))
    return true;
  if (!context.cwd) return false;
  const cwd = context.cwd.endsWith('/') ? context.cwd : `${context.cwd}/`;
  const normal = normalize(path);
  return normal === context.cwd.replace(/\/$/, '') || normal.startsWith(cwd);
}

function normalize(path: string): string {
  const out: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return `/${out.join('/')}`;
}

const GIT_FORBIDDEN: Record<string, string> = {
  push: 'git push lo haces tú',
  commit: 'el commit lo hace la app al aprobar',
  checkout: 'cambiar de rama lo decides tú',
  switch: 'cambiar de rama lo decides tú',
  reset: 'reescribe la historia de la rama',
  rebase: 'reescribe la historia de la rama',
  merge: 'fusionar lo decides tú',
  'cherry-pick': 'mete commits en la rama',
  revert: 'mete commits en la rama',
  am: 'mete commits en la rama',
  tag: 'las etiquetas las pones tú',
  remote: 'cambia los remotos',
  config: 'cambia la configuración de git',
  worktree: 'las carpetas de las tareas las lleva la app',
  'update-ref': 'reescribe la historia de la rama',
  'filter-branch': 'reescribe la historia de la rama',
  'filter-repo': 'reescribe la historia de la rama',
  gc: 'borra historia de git',
  reflog: 'borra historia de git',
  clean: 'borra archivos sin preguntar',
  submodule: 'descarga otros repositorios',
};
const GIT_NETWORK = new Set(['clone', 'fetch', 'pull', 'ls-remote']);

function judgeGit(args: string[], part: string, context: JudgeContext): Verdict {
  const no = (reason: string): Verdict => ({ kind: 'prohibido', reason, part });
  const at = args.findIndex((a) => !a.startsWith('-'));
  const global = at === -1 ? args : args.slice(0, at);
  const sub = at === -1 ? '' : (args[at] ?? '');
  const rest = at === -1 ? [] : args.slice(at + 1);
  // Opciones antes del subcomando que cambian de repositorio o de configuración.
  if (
    global.some((a) =>
      /^(-C|-c|--git-dir|--work-tree|--exec-path|--config-env|--namespace|--attr-source|--super-prefix)/.test(
        a,
      ),
    )
  )
    return no('git sobre otra carpeta o con otra configuración');
  // Deshacer sus propios cambios en archivos sí puede: `git checkout -- a.ts`.
  if (sub === 'checkout' && rest[0] === '--') return LIBRE;
  // `git reset` a secas solo quita del índice; mover la rama, no.
  if (sub === 'reset') {
    return rest.some((a) => /^--(hard|soft|keep|merge)$|[~^]|^HEAD@|^[0-9a-f]{7,40}$/.test(a))
      ? no('reescribe la historia de la rama')
      : LIBRE;
  }
  const why = GIT_FORBIDDEN[sub];
  if (why) return no(why);
  if (
    sub === 'branch' &&
    rest.some((a) => /^-(d|D|m|M|c|C|f)$|^--(delete|move|copy|force)/.test(a))
  )
    return no('las ramas las gestionas tú');
  if (sub === 'stash' && rest.some((a) => a === 'drop' || a === 'clear'))
    return no('borra cambios guardados');
  if (GIT_NETWORK.has(sub)) {
    if (rest.some((a) => /^--(upl|exe)/.test(a) || (sub === 'clone' && /^-[a-z]*u/.test(a))))
      return no('ejecuta otro programa a través de git');
    return { kind: 'preguntar', reason: 'descarga de la red', part };
  }
  // Opciones con las que una consulta escribe un archivo, ejecuta otro programa o mira fuera.
  const options = rest.includes('--') ? rest.slice(0, rest.indexOf('--')) : rest;
  if (
    options.some(
      (a) => /^--(ou|op|ext|no-in|cont)/.test(a) && !/^--(no-indent|contains)/.test(a),
    ) ||
    (sub === 'grep' && options.some((a) => /^-[a-zA-Z]*[Of]/.test(a)))
  )
    return {
      kind: 'preguntar',
      reason: 'git escribiría un archivo, ejecutaría otro programa o leería fuera',
      part,
    };
  // Con una ruta de fuera, `git diff` compara archivos sueltos, sean de quien sean.
  if (sub === 'diff' && rest.some((a) => !a.startsWith('-') && place(a, context) !== 'dentro'))
    return { kind: 'preguntar', reason: OUTSIDE_READ, part };
  return LIBRE;
}

/** De GitHub solo se puede mirar; crear, fusionar, borrar o publicar, nunca. */
function judgeGh(args: string[], part: string): Verdict {
  const [group, action] = args.filter((a) => !a.startsWith('-'));
  const reads = new Set(['view', 'list', 'status', 'diff', 'checks']);
  if (
    group &&
    action &&
    ['pr', 'issue', 'repo', 'run', 'release'].includes(group) &&
    reads.has(action)
  )
    return { kind: 'preguntar', reason: 'consulta GitHub por la red', part };
  return { kind: 'prohibido', reason: 'actuar en GitHub lo haces tú', part };
}

const PM_FORBIDDEN = new Set([
  'publish',
  'unpublish',
  'login',
  'logout',
  'adduser',
  'token',
  'owner',
  'access',
  'deprecate',
  'dist-tag',
  'link',
]);
const PM_INSTALL = new Set([
  'install',
  'i',
  'in',
  'isntall',
  'add',
  'ci',
  'update',
  'up',
  'upgrade',
  'dlx',
  'x',
  'exec',
  'create',
  'init',
]);
/** Órdenes de npm/pnpm/yarn que no son scripts aunque vayan sueltas (`yarn why`). */
const PM_BUILTIN = new Set([
  'run',
  'run-script',
  'test',
  't',
  'start',
  'stop',
  'restart',
  'why',
  'ls',
  'list',
  'outdated',
  'audit',
  'view',
  'info',
  'help',
  'version',
  'config',
  'set',
  'cache',
  'remove',
  'rm',
  'uninstall',
  'prune',
  'pack',
  'explain',
  'root',
  'bin',
  'prefix',
  'doctor',
  'fund',
  'query',
]);

function judgePackageManager(
  program: string,
  args: string[],
  context: JudgeContext,
  depth: number,
  part: string,
): Verdict {
  const no = (reason: string): Verdict => ({ kind: 'prohibido', reason, part });
  if (args.some((a) => a === '-g' || a === '--global' || a === '--location=global'))
    return no('instala para todo el ordenador');
  const words = args.filter((a) => !a.startsWith('-'));
  const sub = words[0];
  if (!sub) {
    // `yarn` o `pnpm` a secas instalan las dependencias.
    return program === 'npm' ? LIBRE : { kind: 'preguntar', reason: 'instala dependencias', part };
  }
  if (PM_FORBIDDEN.has(sub)) return no('publica paquetes o toca tus credenciales');
  if ((sub === 'config' || sub === 'set') && words[1] !== 'get' && words[1] !== 'list')
    return no('cambia la configuración del gestor de paquetes');
  if (sub === 'audit' && words[1] === 'fix')
    return { kind: 'preguntar', reason: 'instala versiones nuevas', part };
  if (PM_INSTALL.has(sub)) return { kind: 'preguntar', reason: 'instala dependencias', part };

  // Un script de package.json: se mira lo que hace de verdad (y sus pre/post).
  const script =
    sub === 'run' || sub === 'run-script'
      ? words[1]
      : sub === 't'
        ? 'test'
        : PM_BUILTIN.has(sub)
          ? ['test', 'start', 'stop', 'restart'].includes(sub)
            ? sub
            : undefined
          : program === 'npm'
            ? undefined
            : sub; // `pnpm build` y `yarn build` también son scripts.
  if (!script || !context.scripts) return LIBRE;
  if (depth > 3) return no('scripts que se llaman unos a otros demasiadas veces');
  let ask: Verdict = LIBRE;
  for (const name of [`pre${script}`, script, `post${script}`]) {
    const body = context.scripts[name];
    if (body === undefined) continue;
    // En Windows, npm ejecuta los scripts con cmd.
    const inside = onWindows(context) ? { ...context, shell: 'cmd' as const } : context;
    const verdict = judgeCommand(body, inside, depth + 1);
    if (verdict.kind === 'prohibido')
      return no(`el script «${name}» de package.json ${verdict.reason}`);
    if (verdict.kind === 'preguntar' && ask.kind === 'libre')
      ask = { kind: 'preguntar', reason: `el script «${name}» ${verdict.reason}`, part };
  }
  return ask;
}

/** Carpetas que se regeneran solas: borrarlas no hace daño. */
const REBUILDABLE =
  /^(\.\/)?(node_modules|dist|build|out|coverage|\.cache|\.vite|\.next|\.turbo|\.parcel-cache|tmp)(\/.*)?$/;

/** `rm -r` de algo que no se regenera solo. */
function massDelete(args: string[], context: JudgeContext): boolean {
  const recursive = args.some((a) => /^-[a-zA-Z]*[rR]/.test(a) || a === '--recursive');
  if (!recursive) return false;
  const targets = args
    .filter((a) => !a.startsWith('-'))
    .map((a) => {
      const [path, { cwd }] = sameRoot(a, context);
      const inside = cwd ? `${cwd.replace(/\/$/, '')}/` : null;
      return inside && path.startsWith(inside) ? path.slice(inside.length) : path;
    });
  return targets.some(
    (t) => !REBUILDABLE.test(t) && !/^\/(private\/)?(tmp|var\/folders)\//.test(t),
  );
}

/** Programas que abren un servidor y se quedan escuchando en un puerto. */
function server(program: string, args: string[]): boolean {
  const first = args.find((a) => !a.startsWith('-'));
  if (args.some((a) => /^--(port|host)(=|$)/.test(a))) return true;
  switch (program) {
    case 'vite':
      return !['build', 'optimize'].includes(first ?? '');
    case 'next':
    case 'nuxt':
    case 'astro':
    case 'remix':
      return first === 'dev' || first === 'start' || first === 'preview';
    case 'webpack':
    case 'ng':
      return first === 'serve';
    case 'storybook':
      return first === 'dev';
    case 'electron-forge':
      return first === 'start';
    case 'http-server':
    case 'serve':
    case 'live-server':
    case 'nodemon':
    case 'json-server':
    case 'electron':
    case 'uvicorn':
      return true;
    case 'python':
    case 'python3':
      return args.includes('http.server');
    case 'php':
      return args.includes('-S');
    case 'rails':
      return first === 's' || first === 'server';
    case 'flask':
      return first === 'run';
    default:
      return false;
  }
}

/** Instalar con cualquier otro gestor (pip, brew, cargo…). */
function installOf(program: string, args: string[]): boolean {
  const words = args.filter((a) => !a.startsWith('-'));
  const [first, second] = words;
  switch (program) {
    case 'pip':
    case 'pip3':
    case 'pipx':
    case 'gem':
    case 'conda':
    case 'mamba':
    case 'port':
    case 'apt':
    case 'apt-get':
    case 'yum':
    case 'dnf':
      return first === 'install' || first === 'upgrade';
    case 'python':
    case 'python3':
      return args.includes('pip') && args.includes('install');
    case 'uv':
      return (
        first === 'add' ||
        first === 'sync' ||
        (first === 'pip' && second === 'install') ||
        (first === 'tool' && second === 'install')
      );
    case 'poetry':
      return first === 'add' || first === 'install' || first === 'update';
    case 'brew':
      return ['install', 'upgrade', 'reinstall', 'tap'].includes(first ?? '');
    case 'cargo':
      return first === 'install' || first === 'add';
    case 'go':
      return first === 'install' || first === 'get';
    case 'winget':
    case 'choco':
    case 'scoop':
      return ['install', 'add', 'upgrade', 'update', 'import'].includes(first ?? '');
    case 'msiexec':
    case 'install-module':
    case 'install-package':
    case 'install-script':
    case 'install-psresource':
    case 'update-module':
    case 'add-appxpackage':
      return true;
    case 'bundle':
    case 'composer':
      return ['install', 'add', 'require', 'update'].includes(first ?? '');
    default:
      return false;
  }
}

/**
 * Lo que dice la lista negra de editar un archivo. Fuera de su carpeta,
 * dentro de .git, los ganchos que se ejecutan al confirmar (.husky, .githooks)
 * o la configuración de las IAs, nunca.
 */
export function judgePath(original: string, given: JudgeContext = {}): Verdict {
  const part = original.slice(0, 300);
  const [path, context] = sameRoot(original, given);
  // El profesor mantiene las skills del proyecto; nadie más escribe en .claude/.
  if (context.skillWriter && projectSkill(path, context)) return LIBRE;
  const secret = secretPath(path, context);
  if (secret) return { kind: 'prohibido', reason: secret, part };
  if (!insideCwd(path, context))
    return { kind: 'prohibido', reason: 'queda fuera de su carpeta', part };
  const rel = context.cwd && path.startsWith(context.cwd) ? path.slice(context.cwd.length) : path;
  if (/(^|\/)\.git(\/|$)/i.test(rel))
    return { kind: 'prohibido', reason: 'toca git por dentro', part };
  if (/(^|\/)\.(husky|githooks)(\/|$)/i.test(rel))
    return { kind: 'prohibido', reason: 'son ganchos que se ejecutan al confirmar', part };
  return LIBRE;
}

/**
 * Leer un archivo: los secretos nunca; fuera de su carpeta, preguntando. (Codex
 * puede leer fuera sin que se le pueda parar a tiempo: su sandbox solo limita
 * dónde escribe.)
 */
export function judgeRead(path: string, context: JudgeContext = {}): Verdict {
  const part = path.slice(0, 300);
  // Las skills del proyecto se pueden leer (no escribir), aunque vivan en .claude/.
  if (projectSkill(path, context)) return LIBRE;
  const secret = secretPath(path, context);
  if (secret) return { kind: 'prohibido', reason: secret, part };
  if (!insideCwd(path, context))
    return { kind: 'preguntar', reason: 'quiere leer fuera de su carpeta', part };
  return LIBRE;
}

/**
 * Una skill del propio proyecto (`.claude/skills/<nombre>` o lo que hay
 * dentro), en su carpeta y sin `..`. Lo demás de `.claude/` sigue prohibido.
 */
export function projectSkill(original: string, given: JudgeContext = {}): boolean {
  const [path, context] = sameRoot(original, given);
  const full = path.replace(/\\/g, '/');
  if (full.split('/').includes('..') || !insideCwd(full, context)) return false;
  const cwd = context.cwd?.replace(/\/$/, '');
  if (full.startsWith('/') && (!cwd || !full.startsWith(`${cwd}/`))) return false;
  const rel = full.startsWith('/') && cwd ? full.slice(cwd.length + 1) : full.replace(/^\.\//, '');
  return /^\.claude\/skills\/[^/]+(\/[^/]|\/?$)/.test(rel);
}

/** Los archivos de la app que forman la lista negra: si una entrega los toca, se avisa. */
export const GUARD_FILES = [
  'src/core/blacklist.ts',
  'src/core/windowsShell.ts',
  'src/core/permissions.ts',
  'electron/agents/guard.ts',
  'electron/agents/install.ts',
  'electron/agents/claude.ts',
  'electron/agents/codex.ts',
  'electron/agents/codexSandbox.ts',
  'electron/agents/teacher.ts',
  'electron/agents/runner.ts',
];

/** Si una entrega toca la propia lista negra (pasa cuando los alumnos trabajan en Chalkteacher). */
export function touchesGuard(paths: readonly string[]): string[] {
  return paths.filter((p) => GUARD_FILES.includes(p));
}

/** Órdenes de npm y compañía que traen algo distinto de lo que pide el proyecto. */
const FETCHES_OTHERS = new Set([
  ...['update', 'up', 'upgrade', 'dlx', 'x', 'exec', 'create', 'init', 'audit'],
]);

/**
 * Lo que quiere hacer, dicho en claro para la petición de permiso
 * («Instalar zod con npm»). La orden exacta va debajo, como detalle.
 */
export function describeCommand(
  command: string,
  context: JudgeContext = {},
  language?: Language,
): string {
  // Se decide con el motivo de siempre, en castellano; solo cambia cómo se cuenta.
  const say = (language ? stringsFor(language) : t).asks;
  const verdict = judgeCommand(command, context);
  if (verdict.kind === 'libre') return say.run(command.slice(0, 120));
  if (verdict.reason === OUTSIDE_READ) return say.readOutside(verdict.part.slice(0, 120));
  const shell = shellOf(context);
  const words =
    shell === 'posix'
      ? unwrap(splitCommand(verdict.part)[0] ?? [])
      : (windowsCommands(verdict.part, shell).commands[0]?.words ?? []);
  const program = shell === 'posix' ? base(words[0] ?? '') : programName(words[0] ?? '');
  const rest = words.slice(1).filter((a) => !a.startsWith('-'));
  const reason = verdict.reason;
  const script = /^el script «([^»]+)» (.*)$/.exec(reason);
  if (script) return say.script(script[1] ?? '', reasonText(script[2] ?? '', language));
  if (reason.startsWith('descarga y ejecuta')) return say.runPackage(rest[0] ?? '?', program);
  if (/^(npm|pnpm|yarn|bun)$/.test(program) && FETCHES_OTHERS.has(rest[0] ?? ''))
    return say.fetchPackages(verdict.part.slice(0, 120));
  if (reason.startsWith('instala')) {
    // Lo que va detrás de install/add (o detrás de `-m pip install`).
    const at = rest.findIndex((w) => ['install', 'i', 'add', 'get', 'require', 'tap'].includes(w));
    const packages = at === -1 ? [] : rest.slice(at + 1);
    return packages.length > 0 ? say.install(list(packages), program) : say.installAll(program);
  }
  if (reason.startsWith('descarga')) {
    const url = words.find((w) => /^https?:\/\//.test(w));
    const host = url ? /^https?:\/\/([^/]+)/.exec(url)?.[1] : null;
    return host ? say.downloadFrom(host) : say.download;
  }
  if (reason.startsWith('abre un servidor')) return say.server;
  if (reason.startsWith('deja un proceso')) return say.background;
  if (reason.startsWith('borra carpetas')) return say.deleteFolders(list(rest));
  if (reason.startsWith('borra o ejecuta')) return say.manyFiles;
  if (reason.startsWith('consulta GitHub')) return say.github;
  const shown = reasonText(reason, language);
  return shown.charAt(0).toUpperCase() + shown.slice(1);

  function list(items: string[]): string {
    return say.list(
      items.slice(0, 4).map((i) => i.slice(0, 60)),
      Math.max(0, items.length - 4),
    );
  }
}

/** Programas que solo leen o cuentan: con la lista negra de acuerdo, no hace falta preguntar. */
const READ_ONLY = new Set([
  'cat',
  'head',
  'tail',
  'wc',
  'ls',
  'pwd',
  'echo',
  'printf',
  'which',
  'file',
  'stat',
  'grep',
  'egrep',
  'rg',
  'diff',
  'cmp',
  'sort',
  'uniq',
  'cut',
  'tr',
  'tree',
  'du',
  'shasum',
  'sha1sum',
  'sha256sum',
  'md5',
  'md5sum',
  'basename',
  'dirname',
  'realpath',
  'true',
  'test',
  '[',
  'date',
  'jq',
]);
/** Lo que se puede consultar de git sin cambiar nada. */
const GIT_READ = new Set([
  'status',
  'diff',
  'log',
  'show',
  'blame',
  'ls-files',
  'rev-parse',
  'grep',
  'shortlog',
  'describe',
  'cat-file',
  'ls-tree',
  'merge-base',
]);

/** Opciones largas de sort que ni escriben ni ejecutan nada. */
const SORT_LONG =
  /^--(reverse|unique|ignore-case|ignore-leading-blanks|dictionary-order|numeric-sort|general-numeric-sort|human-numeric-sort|version-sort|month-sort|random-sort|stable|check|zero-terminated|key=.*|field-separator=.*)$/;

/**
 * Una orden que solo consulta (leer, contar, buscar, git de solo lectura)
 * dentro de su carpeta, sin escribir en ningún archivo. Con Claude Code se deja
 * pasar sin preguntar: lo demás sigue su camino (la lista negra, tu nivel de
 * permisos o tu respuesta). Ante cualquier duda, no lo es.
 */
export function readOnlyCommand(command: string, context: JudgeContext = {}): boolean {
  if (shellOf(context) !== 'posix') return false; // En Windows, de momento, siempre se mira.
  // Subórdenes y agrupaciones: lo que se lee depende de lo que otra escriba.
  if (/[()`]/.test(command.replace(/'[^']*'/g, ''))) return false;
  const parts = splitCommand(command);
  if (parts.length === 0) return false;
  return parts.every((part) => {
    if (part[0] === '>') return part[1] === '/dev/null';
    if (part[0] === '<<') return true;
    if (part[0] === '<') return place(part[1] ?? '', context) === 'dentro';
    const { words, env, wrapped } = peel(part);
    if (wrapped || env.some((assignment) => !HARMLESS_ENV.test(assignment))) return false;
    // El programa del sistema, no uno con el mismo nombre en su carpeta.
    const program = (words[0] ?? '').replace(/^\/(usr\/)?bin\//, '');
    const args = words.slice(1);
    if (program.includes('/') || judgeWords(words, context, 0).kind !== 'libre') return false;
    if (program === 'git') {
      const sub = args.find((a) => !a.startsWith('-'));
      return sub !== undefined && GIT_READ.has(sub);
    }
    if (program !== 'find' && !READ_ONLY.has(program)) return false;
    if (!onlyReads(program, args)) return false;
    return (readPaths(program, args) ?? []).every((path) => place(path, context) === 'dentro');
  });
}

/** Si, con esas opciones, un programa de consulta ni escribe ni ejecuta otra cosa. */
function onlyReads(program: string, args: string[]): boolean {
  const long = args.filter((a) => a.startsWith('--') && a !== '--');
  const short = (letters: RegExp) => args.some((a) => /^-[^-]/.test(a) && letters.test(a));
  switch (program) {
    case 'find':
      return !args.some((a) => /^-(exec|ok|delete|fprint|fls)/.test(a));
    case 'sort':
      return !short(/[oTS]/) && long.every((a) => SORT_LONG.test(a));
    case 'uniq': // Su segundo archivo es donde escribe.
      return args.filter((a) => !a.startsWith('-') && !/^\d+$/.test(a)).length <= 1;
    case 'rg':
      return !short(/^-[a-zA-Z]*z/) && long.every((a) => a === '--files' || PATTERN_LONG.test(a));
    case 'jq': // Un filtro puede cargar módulos de otra carpeta.
      return !args.some((a) => /\b(import|include)\b/.test(a));
    case 'tree':
      return !short(/o/) && !long.some((a) => a.startsWith('--ou'));
    case 'file':
      return !short(/C/) && !long.some((a) => a.startsWith('--com'));
    case 'date':
      return args.every((a) => /^[+-]/.test(a)) && !short(/s/) && !long.some((a) => /^--s/.test(a));
    default:
      return true;
  }
}
