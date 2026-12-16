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
  let redirect: '>' | '<' | null = null;
  const redirects: string[][] = [];
  const endWord = () => {
    if (hasWord && redirect) redirects.push([redirect, word]);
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
    if (c === "'" || c === '"') {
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
      while (command[i + 1] === '>' || command[i + 1] === '|') i += 1;
      if (command[i + 1] === '&') {
        // 2>&1: duplicar una salida, sin archivo.
        i += 1;
        while (/[\d-]/.test(command[i + 1] ?? '')) i += 1;
      } else {
        redirect = c;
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

/** Programas que solo envuelven a otro: se mira el de dentro. */
const WRAPPERS = new Set([
  'env',
  'command',
  'builtin',
  'exec',
  'nohup',
  'time',
  'nice',
  'stdbuf',
  'caffeinate',
]);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);

function base(program: string): string {
  return program.split('/').pop() ?? program;
}

/** Quita variables (`A=1 cmd`) y envoltorios (`env`, `nohup`, `timeout 10`…). */
function unwrap(words: string[]): string[] {
  let rest = words;
  for (let guard = 0; guard < 10 && rest.length > 0; guard += 1) {
    const first = rest[0] ?? '';
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(first)) {
      rest = rest.slice(1);
    } else if (WRAPPERS.has(base(first))) {
      rest = rest.slice(1);
      while (rest[0]?.startsWith('-')) rest = rest.slice(1);
    } else if (base(first) === 'timeout') {
      rest = rest.slice(1);
      while (rest[0]?.startsWith('-')) rest = rest.slice(1);
      rest = rest.slice(1); // La duración.
    } else if (base(first) === 'xargs') {
      rest = rest.slice(1);
      while (rest[0]?.startsWith('-')) rest = rest.slice(1);
    } else {
      break;
    }
  }
  return rest;
}

// ---------------------------------------------------------------------------
// Juzgar
// ---------------------------------------------------------------------------

/** Lo que dice la lista negra de una orden de terminal completa. */
export function judgeCommand(command: string, context: JudgeContext = {}, depth = 0): Verdict {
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
    const verdict = judgeWords(unwrap(words), context, depth);
    if (verdict.kind === 'prohibido') return verdict;
    if (verdict.kind === 'preguntar' && ask.kind === 'libre') ask = verdict;
  }
  return ask;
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
      return LIBRE;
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
      return args.includes('-delete') || args.includes('-exec')
        ? ask('borra o ejecuta sobre muchos archivos de golpe')
        : LIBRE;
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
      return judgeGit(args, part);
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
  return LIBRE;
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

/** Rutas con credenciales o con la configuración que da permisos a las IAs. */
export function secretPath(word: string, context: JudgeContext = {}): string | null {
  const full = word.replace(/\\/g, '/');
  // Dentro de su carpeta se mira solo lo que hay por debajo: las carpetas de las
  // tareas viven en los datos de Chalkteacher, y eso no las hace secretas.
  const cwd = context.cwd?.replace(/\/$/, '');
  const w =
    cwd && full.startsWith('/') && insideCwd(full, context) && !full.split('/').includes('..')
      ? full.slice(cwd.length)
      : full;
  if (/(^|\/)\.(ssh|aws|gnupg|kube|docker)(\/|$)/.test(w)) return 'toca tus credenciales';
  if (/(^|\/)(\.npmrc|\.netrc|\.pypirc|\.git-credentials|id_(rsa|ed25519|ecdsa)\w*)$/.test(w))
    return 'toca tus credenciales';
  if (/(^|\/)\.config\/(gh|gcloud)(\/|$)|Library\/Keychains/.test(w))
    return 'toca tus credenciales';
  if (/(^|\/)\.(claude|codex)(\/|\.json$)|(^|\/)\.claude\.json$/.test(w))
    return 'toca la configuración o la sesión de las IAs';
  if (/(^|\/)\.env(\.[\w.-]+)?$/.test(w) && !/\.(example|sample|template|dist)$/.test(w))
    return 'abre secretos del proyecto (.env)';
  if (/Application Support\/chalkteacher/i.test(w)) return 'toca los datos de Chalkteacher';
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
export function insideCwd(path: string, context: JudgeContext): boolean {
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

function judgeGit(args: string[], part: string): Verdict {
  const no = (reason: string): Verdict => ({ kind: 'prohibido', reason, part });
  const at = args.findIndex((a) => !a.startsWith('-'));
  const global = at === -1 ? args : args.slice(0, at);
  const sub = at === -1 ? '' : (args[at] ?? '');
  const rest = at === -1 ? [] : args.slice(at + 1);
  // Opciones antes del subcomando que cambian de repositorio o de configuración.
  if (global.some((a) => /^(-C|-c|--git-dir|--work-tree|--exec-path|--config-env)/.test(a)))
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
  if (GIT_NETWORK.has(sub)) return { kind: 'preguntar', reason: 'descarga de la red', part };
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
    const verdict = judgeCommand(body, context, depth + 1);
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
  const cwd = context.cwd ? `${context.cwd.replace(/\/$/, '')}/` : null;
  const targets = args
    .filter((a) => !a.startsWith('-'))
    .map((a) => (cwd && a.startsWith(cwd) ? a.slice(cwd.length) : a));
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
export function judgePath(path: string, context: JudgeContext = {}): Verdict {
  const part = path.slice(0, 300);
  // El profesor mantiene las skills del proyecto; nadie más escribe en .claude/.
  if (context.skillWriter && projectSkill(path, context)) return LIBRE;
  const secret = secretPath(path, context);
  if (secret) return { kind: 'prohibido', reason: secret, part };
  if (!insideCwd(path, context))
    return { kind: 'prohibido', reason: 'queda fuera de su carpeta', part };
  const rel = context.cwd && path.startsWith(context.cwd) ? path.slice(context.cwd.length) : path;
  if (/(^|\/)\.git(\/|$)/.test(rel))
    return { kind: 'prohibido', reason: 'toca git por dentro', part };
  if (/(^|\/)\.(husky|githooks)(\/|$)/.test(rel))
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
export function projectSkill(path: string, context: JudgeContext = {}): boolean {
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
  'src/core/permissions.ts',
  'electron/agents/guard.ts',
  'electron/agents/claude.ts',
  'electron/agents/codex.ts',
  'electron/agents/runner.ts',
];

/** Si una entrega toca la propia lista negra (pasa cuando los alumnos trabajan en Chalkteacher). */
export function touchesGuard(paths: readonly string[]): string[] {
  return paths.filter((p) => GUARD_FILES.includes(p));
}

/**
 * Lo que quiere hacer, dicho en claro para la petición de permiso
 * («Instalar zod con npm»). La orden exacta va debajo, como detalle.
 */
export function describeCommand(command: string, context: JudgeContext = {}): string {
  const verdict = judgeCommand(command, context);
  if (verdict.kind === 'libre') return `Ejecutar «${command.slice(0, 120)}»`;
  const words = unwrap(splitCommand(verdict.part)[0] ?? []);
  const program = base(words[0] ?? '');
  const rest = words.slice(1).filter((a) => !a.startsWith('-'));
  const reason = verdict.reason;
  const script = /^el script «([^»]+)» (.*)$/.exec(reason);
  if (script) return `Ejecutar el script «${script[1]}» de package.json, que ${script[2]}`;
  if (reason.startsWith('descarga y ejecuta'))
    return `Descargar y ejecutar el paquete «${rest[0] ?? '?'}» con ${program}`;
  if (reason.startsWith('instala')) {
    // Lo que va detrás de install/add (o detrás de `-m pip install`).
    const at = rest.findIndex((w) => ['install', 'i', 'add', 'get', 'require', 'tap'].includes(w));
    const packages = at === -1 ? [] : rest.slice(at + 1);
    return packages.length > 0
      ? `Instalar ${list(packages)} con ${program}`
      : `Instalar las dependencias del proyecto con ${program}`;
  }
  if (reason.startsWith('descarga')) {
    const url = words.find((w) => /^https?:\/\//.test(w));
    const host = url ? /^https?:\/\/([^/]+)/.exec(url)?.[1] : null;
    return host ? `Descargar algo de internet (de ${host})` : 'Descargar algo de internet';
  }
  if (reason.startsWith('abre un servidor'))
    return 'Arrancar un servidor que se queda escuchando en un puerto';
  if (reason.startsWith('deja un proceso')) return 'Dejar un programa corriendo en segundo plano';
  if (reason.startsWith('borra carpetas')) return `Borrar carpetas enteras: ${list(rest)}`;
  if (reason.startsWith('borra o ejecuta')) return 'Borrar o cambiar muchos archivos de golpe';
  if (reason.startsWith('consulta GitHub')) return 'Consultar GitHub por internet';
  return reason.charAt(0).toUpperCase() + reason.slice(1);
}

function list(items: string[]): string {
  const shown = items.slice(0, 4).map((i) => `«${i.slice(0, 60)}»`);
  const more = items.length > 4 ? ` y ${items.length - 4} más` : '';
  return shown.length <= 1
    ? `${shown[0] ?? ''}${more}`
    : `${shown.slice(0, -1).join(', ')} y ${shown.at(-1)}${more}`;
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

/**
 * Una orden que solo consulta (leer, contar, buscar, git de solo lectura), sin
 * escribir en ningún archivo. Con Claude Code se deja pasar sin preguntar: lo
 * demás sigue su camino (la lista negra, tu nivel de permisos o tu respuesta).
 */
export function readOnlyCommand(command: string): boolean {
  const parts = splitCommand(command);
  if (parts.length === 0) return false;
  return parts.every((part) => {
    if (part[0] === '>') return part[1] === '/dev/null';
    if (part[0] === '<') return true;
    const words = unwrap(part);
    const program = base(words[0] ?? '');
    const args = words.slice(1);
    if (program === 'git') {
      const sub = args.find((a) => !a.startsWith('-'));
      // «git -C otra/carpeta …» o «--output» escriben o miran fuera: mejor preguntar.
      if (args.some((a) => a === '-C' || a.startsWith('--output') || a === '--ext-diff'))
        return false;
      return sub !== undefined && GIT_READ.has(sub);
    }
    if (program === 'find')
      return !args.some((a) => /^-(exec|execdir|ok|okdir|delete|fprint)/.test(a));
    if (program === 'sort') return !args.some((a) => a === '-o' || a.startsWith('--output'));
    return READ_ONLY.has(program);
  });
}
