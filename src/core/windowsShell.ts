/**
 * Las órdenes de Windows (PowerShell y cmd), dichas con las palabras que ya
 * entiende la lista negra: `Remove-Item -Recurse x` pasa a ser `rm -r x`,
 * `Set-Content a.txt hola` escribe en `a.txt`, `iwr` es `curl`… Así hay una sola
 * lista con las reglas (blacklist.ts) y aquí solo se traduce.
 *
 * No es un PowerShell completo: ante la duda, lo que no se sabe se marca con un
 * `$` (no se sabe adónde apunta) y la lista negra decide.
 *
 * Sin dependencias, como blacklist.ts.
 */

export type Shell = 'powershell' | 'cmd' | 'posix';

/** Una orden simple ya traducida. */
export interface Translated {
  words: string[];
  /** Como la escribió el alumno, para enseñarla. */
  shown: string;
  /** Un guion para otro shell, que hay que mirar aparte. */
  script?: { shell: Shell; text: string };
  /** Lo que se sabe de ella sin mirar sus palabras. */
  why?: 'segundo plano' | 'no se ve' | 'muchos' | 'otro sistema' | 'escondida' | 'entorno';
}

export interface Parsed {
  commands: Translated[];
  background: boolean;
}

interface Simple {
  words: string[];
  /** Lo que recibe por la tubería. */
  from: Simple | null;
}

/** Une los elementos de una lista (`a, b`): una sola posición con varias rutas. */
const LIST = '\0';
/** Lo que devuelve un paréntesis o un bloque: no se sabe qué es. */
const UNKNOWN = '$()';
/** Delante de lo que va entre comillas: un texto a secas no es una orden. */
const QUOTED = '\u0001';
/** El operador de llamada, que sí ejecuta un texto: `& "C:\\…\\git.exe" push`. */
const CALL = '\u0002';

const bare = (word: string) => word.replaceAll(QUOTED, '');

export function windowsCommands(command: string, shell: 'powershell' | 'cmd'): Parsed {
  const simple: Simple[] = [];
  const background =
    shell === 'cmd' ? (splitCmd(command, simple), false) : splitPowerShell(command, simple);
  const values = new Map<string, string>();
  return { commands: simple.flatMap((one) => translate(one, shell, values)), background };
}

// ---------------------------------------------------------------------------
// Partir
// ---------------------------------------------------------------------------

/** El cierre de un paréntesis o una llave, saltando lo que va entre comillas. */
function closing(text: string, from: number, open: string, close: string): number {
  let depth = 1;
  let quote = '';
  for (let i = from; i < text.length; i += 1) {
    const c = text[i] ?? '';
    if (c === '`') i += 1;
    else if (quote) {
      if (c === quote) quote = '';
    } else if (c === "'" || c === '"') quote = c;
    else if (c === open) depth += 1;
    else if (c === close && (depth -= 1) === 0) return i;
  }
  return text.length;
}

/** Parte un guion de PowerShell. Devuelve si deja algo en segundo plano. */
function splitPowerShell(original: string, out: Simple[]): boolean {
  // PowerShell acepta también las comillas y los guiones tipográficos.
  const text = original
    .replace(/[\u2018-\u201b]/g, "'")
    .replace(/[\u201c-\u201e]/g, '"')
    .replace(/[\u2013-\u2015]/g, '-');
  let background = false;
  let words: string[] = [];
  let word = '';
  let hasWord = false;
  let join = false;
  let redirect = false;
  let from: Simple | null = null;
  const redirects: string[] = [];

  const inside = (script: string) => {
    if (splitPowerShell(script, out)) background = true;
  };
  const endWord = () => {
    if (!hasWord) return;
    if (redirect) redirects.push(bare(word));
    else if (join && words.length > 0) words.push(`${words.pop() ?? ''}${LIST}${word}`);
    else words.push(word);
    redirect = false;
    join = false;
    word = '';
    hasWord = false;
  };
  const endCommand = (pipe = false) => {
    endWord();
    if (words.length > 0 && words.some((w) => w !== CALL)) {
      const one = { words, from };
      out.push(one);
      from = pipe ? one : null;
    } else if (!pipe && redirects.length > 0) from = null;
    for (const target of redirects.splice(0)) out.push({ words: ['>', target], from: null });
    words = [];
    join = false;
  };

  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] ?? '';
    const next = text[i + 1] ?? '';
    if (c === '@' && (next === "'" || next === '"') && /^[ \t]*\r?\n/.test(text.slice(i + 2))) {
      // Un texto de varias líneas (@' … '@): cierra al principio de una línea.
      const end = text.indexOf(`\n${next}@`, i + 2);
      const body = text.slice(i + 2, end === -1 ? text.length : end);
      if (next === '"') for (const script of expressions(body)) inside(script);
      word += body.trim();
      hasWord = true;
      i = end === -1 ? text.length : end + 2;
    } else if (c === "'") {
      if (!hasWord) word = QUOTED;
      hasWord = true;
      for (i += 1; i < text.length; i += 1) {
        if (text[i] === "'" && text[i + 1] === "'") i += 1;
        else if (text[i] === "'") break;
        word += text[i];
      }
    } else if (c === '"') {
      if (!hasWord) word = QUOTED;
      hasWord = true;
      let body = '';
      for (i += 1; i < text.length; i += 1) {
        if (text[i] === '`') body += text[++i] ?? '';
        else if (text[i] === '"' && text[i + 1] === '"') body += text[++i];
        else if (text[i] === '"') break;
        else if (text[i] === '$' && text[i + 1] === '(') {
          const end = closing(text, i + 2, '(', ')');
          inside(text.slice(i + 2, end));
          body += UNKNOWN;
          i = end;
        } else body += text[i];
      }
      word += body;
    } else if (c === '`') {
      if (next === '\r' && text[i + 2] === '\n') i += 2;
      else {
        i += 1;
        if (next !== '\n') {
          word += next;
          hasWord = true;
        }
      }
    } else if (c === '<' && next === '#') {
      const end = text.indexOf('#>', i + 2);
      i = end === -1 ? text.length : end + 1;
    } else if (c === '#' && !hasWord) {
      while (i + 1 < text.length && text[i + 1] !== '\n') i += 1;
    } else if (c === '$' && next === '{') {
      const end = closing(text, i + 2, '{', '}');
      word += `$${text.slice(i + 2, end)}`;
      hasWord = true;
      i = end;
    } else if (c === '(' || c === '{') {
      const end = closing(text, i + 1, c, c === '(' ? ')' : '}');
      const body = text.slice(i + 1, end);
      if (c === '(' && hasWord && /(\]::|\.)\w+$/.test(word)) {
        // Una llamada de .NET: `[IO.File]::Delete('a')`. Sus argumentos son sus palabras.
        endWord();
        const inner: Simple[] = [];
        if (splitPowerShell(body, inner)) background = true;
        words.push(...(inner[inner.length - 1]?.words ?? []));
        out.push(...inner.slice(0, -1));
      } else {
        inside(body);
        word += UNKNOWN;
        hasWord = true;
        if (c === '{') endWord();
      }
      i = end;
    } else if (c === ',') {
      endWord();
      join = true;
    } else if (c === '>') {
      if (hasWord && /^[\d*]$/.test(word)) {
        word = '';
        hasWord = false;
      }
      endWord();
      if (next === '>') i += 1;
      if (text[i + 1] === '&') i += 2;
      else redirect = true;
    } else if (c === '|') {
      if (next === '|') i += 1;
      endCommand(next !== '|');
    } else if (c === '&') {
      if (next === '&') {
        i += 1;
        endCommand();
      } else if (hasWord || words.some((w) => w !== CALL)) {
        background = true;
        endCommand();
      } else words.push(CALL);
    } else if (c === ';' || c === '\n') {
      if (c === '\n' && !hasWord && words.length === 0 && from) continue; // Tras una `|`.
      endCommand();
    } else if (/\s/.test(c)) {
      endWord();
    } else if (c === '=' && /^\$[\w:]+[+*/-]?$/.test(word) && words.length === 0) {
      // `$x=1`, sin espacios.
      const plus = /[+*/-]$/.test(word);
      if (plus) word = word.slice(0, -1);
      endWord();
      words.push(plus ? '+=' : '=');
    } else {
      word += c;
      hasWord = true;
    }
  }
  endCommand();
  return background;
}

/** Lo de dentro de cada `$(…)` de un texto. */
function expressions(body: string): string[] {
  const found: string[] = [];
  for (let i = body.indexOf('$('); i !== -1; i = body.indexOf('$(', i)) {
    const end = closing(body, i + 2, '(', ')');
    found.push(body.slice(i + 2, end));
    i = end;
  }
  return found;
}

/** Parte una línea de cmd: solo entiende las comillas dobles y escapa con `^`. */
function splitCmd(text: string, out: Simple[]): void {
  let words: string[] = [];
  let word = '';
  let hasWord = false;
  let quoted = false;
  let redirect: '>' | '<' | null = null;
  let from: Simple | null = null;
  const redirects: string[][] = [];
  const endWord = () => {
    if (hasWord && redirect) redirects.push([redirect, word]);
    else if (hasWord) words.push(word);
    if (hasWord) redirect = null;
    word = '';
    hasWord = false;
  };
  const endCommand = (pipe = false) => {
    endWord();
    const one = words.length > 0 ? { words, from } : null;
    if (one) out.push(one);
    from = pipe ? one : null;
    for (const target of redirects.splice(0)) out.push({ words: target, from: null });
    words = [];
  };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] ?? '';
    const next = text[i + 1] ?? '';
    if (c === '"') {
      quoted = !quoted;
      hasWord = true;
    } else if (quoted && c !== '\n') {
      word += c;
    } else if (c === '^') {
      i += 1;
      if (next === '\r') i += 1;
      else if (next !== '\n') {
        word += next;
        hasWord = true;
      }
    } else if (c === '>' || c === '<') {
      if (/^\d$/.test(word)) {
        word = '';
        hasWord = false;
      }
      endWord();
      if (next === '>') i += 1;
      if (text[i + 1] === '&') i += 2;
      else redirect = c;
    } else if (c === '|') {
      if (next === '|') i += 1;
      endCommand(next !== '|');
    } else if (/[&\n()]/.test(c)) {
      quoted = false;
      endCommand();
    } else if (/\s/.test(c)) {
      endWord();
    } else {
      word += c;
      hasWord = true;
    }
  }
  endCommand();
}

/** Las palabras de una orden escrita con comillas de shell, como la cuenta Codex. */
export function shellWords(command: string): string[] {
  const words: string[] = [];
  const word =
    /(?:[^\s'"\\]|\\[\s\S]|'[^']*(?:'|$)|"(?:[^"\\]|\\[\s\S])*(?:"|$))+/g; /* sin retrocesos */
  for (const [raw] of command.matchAll(word)) {
    words.push(
      raw.replace(
        /'([^']*)(?:'|$)|"((?:[^"\\]|\\[\s\S])*)(?:"|$)|\\([\s\S])/g,
        (_all, single?: string, double?: string, escaped?: string) =>
          single ?? double?.replace(/\\(["\\$`\n])/g, '$1') ?? escaped ?? '',
      ),
    );
  }
  return words;
}

// ---------------------------------------------------------------------------
// Shells dentro de shells
// ---------------------------------------------------------------------------

/** El nombre de un programa, sin carpeta, sin extensión y en minúsculas. */
export function programName(program: string): string {
  const name = program.split(/[\\/]/).pop() ?? program;
  return name.toLowerCase().replace(/\.(exe|cmd|bat|com|ps1)$/, '');
}

type Invocation = NonNullable<Translated['script']> | 'escondida' | null;

/** El guion que ejecuta `powershell -Command …`, `cmd /c …` o `bash -c …`; null si no lo lleva. */
export function shellInvocation(words: readonly string[]): Invocation {
  const program = programName(words[0] ?? '');
  const args = words.slice(1);
  const quoted = (rest: string[]) =>
    rest.length === 1
      ? (rest[0] ?? '')
      : rest.map((w) => (/[\s&|<>()]/.test(w) ? `"${w}"` : w)).join(' ');
  if (program === 'powershell' || program === 'pwsh') {
    for (let i = 0; i < args.length; i += 1) {
      const option = /^[-/](\w+)$/.exec(args[i] ?? '')?.[1]?.toLowerCase();
      if (option === undefined) {
        // Sin opción: `powershell` lo ejecuta como orden; `pwsh`, como archivo.
        return program === 'powershell'
          ? { shell: 'powershell', text: args.slice(i).join(' ') }
          : null;
      }
      if ('command'.startsWith(option) || option === 'commandwithargs' || option === 'cwa')
        return { shell: 'powershell', text: args.slice(i + 1).join(' ') };
      if (option === 'ec' || 'encodedcommand'.startsWith(option)) return 'escondida';
      if ('file'.startsWith(option)) return null;
      if (/^(ex|ep|w(i|$)|v|in|of|o|if|ps|se|cu|co)/.test(option)) i += 1; // Opciones con valor.
    }
    return null;
  }
  if (program === 'cmd') {
    const at = args.findIndex((a) => /^\/[ckr]/i.test(a));
    if (at === -1) return null;
    const rest = [(args[at] ?? '').slice(2), ...args.slice(at + 1)].filter(Boolean);
    return { shell: 'cmd', text: quoted(rest) };
  }
  if (/^(ba|z|da|k)?sh$/.test(program)) {
    const at = args.findIndex((a) => /^-[a-z]*c[a-z]*$/.test(a));
    return at === -1 ? null : { shell: 'posix', text: args[at + 1] ?? '' };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Traducir
// ---------------------------------------------------------------------------

/** Carpetas que Windows guarda en variables. */
const FOLDERS: Record<string, string> = {
  userprofile: '~',
  home: '~',
  homepath: '~',
  onedrive: '~\\OneDrive',
  appdata: '~\\AppData\\Roaming',
  localappdata: '~\\AppData\\Local',
  temp: 'C:\\Users\\_\\AppData\\Local\\Temp',
  tmp: 'C:\\Users\\_\\AppData\\Local\\Temp',
  programfiles: 'C:\\Program Files',
  'programfiles(x86)': 'C:\\Program Files (x86)',
  programdata: 'C:\\ProgramData',
  allusersprofile: 'C:\\ProgramData',
  public: 'C:\\Users\\Public',
  systemroot: 'C:\\Windows',
  windir: 'C:\\Windows',
  systemdrive: 'C:',
  homedrive: 'C:',
};

/** Pone las carpetas conocidas y los textos que el propio guion dio a sus variables. */
function expand(word: string, shell: 'powershell' | 'cmd', values: Map<string, string>): string {
  const known = (all: string, name: string) => FOLDERS[name.toLowerCase()] ?? all;
  const full =
    shell === 'cmd'
      ? word
          .replace(/%~?dp0/gi, '$dp0')
          .replace(/%([\w()]+)(?::[^%]*)?%/g, (_all, name: string) =>
            name.toLowerCase() === 'cd' ? '.' : known(`$${name}`, name),
          )
          .replace(/%%?~?\w*/g, '$x')
          .replace(/![\w]+!/g, '$x')
      : word
          .replace(/\$env:([\w]+(?:\(x86\))?)/gi, known)
          .replace(/\$home\b/gi, '~')
          .replace(/\$pwd\b(\.path\b)?/gi, '.')
          .replace(/^\$null$/i, '/dev/null')
          .replace(
            /\$(?:(?:script|global|local|private):)?(\w+)(?![\w:.[(])/gi,
            (all, name: string) => values.get(name.toLowerCase()) ?? all,
          );
  return full
    .replace(/^nul:?$/i, '/dev/null')
    .replace(/^~[\\/]AppData[\\/]Local[\\/]Temp(?=[\\/]|$)/i, FOLDERS['temp'] ?? '');
}

/** Opciones de PowerShell que llevan una ruta detrás. */
const PATHS = ['path', 'literalpath', 'lp', 'pspath', 'filepath', 'fullname', 'outfile'];
const TARGETS = ['destination', 'destinationpath', 'target'];
/** Opciones que van solas. */
const SWITCHES = [
  ...['recurse', 'force', 'confirm', 'whatif', 'append', 'nonewline', 'raw', 'passthru', 'file'],
  ...['directory', 'hidden', 'noclobber', 'quiet', 'simplematch', 'casesensitive', 'allmatches'],
  ...['list', 'notmatch', 'wait', 'followsymlink', 'asbytestream', 'readonly', 'system'],
  ...['verbose', 'debug', 'asjob', 'nonewwindow', 'usebasicparsing', 'notypeinformation'],
];

interface Options {
  /** Lo que va sin opción delante, por posiciones. */
  plain: string[][];
  /** El valor de cada opción, con su nombre como lo escribió (en minúsculas). */
  named: Map<string, string[]>;
  switches: Set<string>;
}

/** Separa las opciones de una orden de PowerShell; admite nombres cortados (`-rec`). */
function options(args: readonly string[]): Options {
  const found: Options = { plain: [], named: new Map(), switches: new Set() };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    const option = /^-([a-z]\w*)(?::([\s\S]*))?$/i.exec(arg);
    if (!option) {
      found.plain.push(arg.split(LIST));
      continue;
    }
    const name = (option[1] ?? '').toLowerCase();
    // `-f` y `-rf` son de costumbre: PowerShell pide el nombre, pero se entiende qué quieren.
    const alone =
      /^[rf]+$/.test(name) ||
      SWITCHES.includes(name) ||
      (![...PATHS, ...TARGETS].some((p) => p.startsWith(name)) &&
        name !== 'verb' &&
        SWITCHES.some((s) => s.startsWith(name)));
    if (alone) {
      found.switches.add(name);
    } else {
      const value = option[2] || args[(i += 1)];
      if (value !== undefined) found.named.set(name, value.split(LIST));
    }
  }
  return found;
}

const has = (found: Options, name: string, shortest = 1) =>
  [...found.switches].some((s) => s.length >= shortest && name.startsWith(s));

/** El valor de una opción, aunque esté cortada. */
function value(found: Options, names: readonly string[]): string[] {
  for (const [name, given] of found.named) if (names.some((n) => n.startsWith(name))) return given;
  return [];
}

/** Las rutas de una orden: las de sus opciones y las que van en las primeras posiciones. */
function paths(found: Options, positions: number): string[] {
  const named = [...value(found, PATHS), ...value(found, TARGETS)];
  const left = Math.max(
    0,
    positions -
      (value(found, PATHS).length > 0 ? 1 : 0) -
      (value(found, TARGETS).length > 0 ? 1 : 0),
  );
  return [...named, ...found.plain.slice(0, left).flat()];
}

const table = (groups: Record<string, string>): Map<string, string> =>
  new Map(
    Object.entries(groups).flatMap(([to, names]) =>
      names.split(' ').map((name): [string, string] => [name, to]),
    ),
  );

/** A qué equivale cada orden de Windows. */
const MEANS = table({
  rm: 'remove-item ri rm del erase rd rmdir',
  write:
    'set-content add-content ac clear-content clc out-file tee-object tee export-csv epcsv export-clixml start-transcript',
  create: 'new-item ni mkdir md',
  archive: 'compress-archive expand-archive',
  cat: 'get-content gc type cat get-childitem gci dir ls get-item gi get-filehash import-csv import-clixml more',
  grep: 'select-string sls',
  mv: 'move-item mi move mv rename-item rni ren rename',
  cp: 'copy-item cpi copy cp',
  cd: 'set-location sl cd chdir push-location pushd',
  property:
    'set-itemproperty sp new-itemproperty remove-itemproperty rp rename-itemproperty clear-itemproperty set-item si clear-item',
  curl: 'invoke-webrequest iwr curl wget invoke-restmethod irm start-bitstransfer bitsadmin',
  start: 'start-process saps start start-job sajb start-threadjob',
  iex: 'invoke-expression iex',
  sudo: 'runas gsudo sudo',
  each: 'foreach-object foreach %',
  ssh: 'enter-pssession etsn new-pssession nsn mstsc psexec plink pscp putty ssh scp sftp ftp telnet',
  security: 'cmdkey vaultcmd import-certificate import-pfxcertificate export-pfxcertificate',
  defaults: 'setx set-executionpolicy',
  // Discos, servicios, tareas programadas, arranque, usuarios, red y registro.
  launchctl:
    'format diskpart format-volume clear-disk initialize-disk new-partition remove-partition set-partition resize-partition set-disk chkdsk bcdedit bcdboot bootrec vssadmin wbadmin fsutil cipher shutdown logoff restart-computer stop-computer schtasks register-scheduledtask set-scheduledtask unregister-scheduledtask enable-scheduledtask disable-scheduledtask new-service set-service start-service stop-service restart-service remove-service suspend-service net net1 regedit regsvr32 rundll32 mshta wscript cscript wmic invoke-cimmethod invoke-wmimethod set-ciminstance remove-ciminstance set-mppreference add-mppreference netsh new-netfirewallrule set-netfirewallrule set-netfirewallprofile enable-windowsoptionalfeature disable-windowsoptionalfeature dism powercfg wevtutil clear-eventlog new-localuser set-localuser add-localgroupmember enable-psremoting clear-recyclebin',
});

/** Programas de consola cuyas opciones empiezan por «/» (`robocopy a b /MIR`). */
const slashOptions = (args: readonly string[]) =>
  args.filter((a) => !/^(\/[a-z?-]+(:[^\\/]*)?)+$/i.test(a));

/** Las rutas del registro, del almacén de certificados y del entorno. */
const REGISTRY = /^(hk(lm|cu|cr|u|cc|ey_\w+)(:|\\|$)|.*registry::)/i;

function translate(
  simple: Simple,
  shell: 'powershell' | 'cmd',
  values: Map<string, string>,
): Translated[] {
  const shown = bare(simple.words.filter((w) => w !== CALL).join(' '))
    .split(LIST)
    .join(', ');
  const peeled = shell === 'cmd' ? peelCmd(simple.words) : peelPowerShell(simple.words);
  const called = peeled[0] === CALL;
  if (called) peeled.shift();
  // Un texto a secas ('format') solo se enseña o se guarda: no se ejecuta.
  if (!called && peeled[0]?.startsWith(QUOTED) && !shellInvocation(peeled.map(bare))) return [];
  const raw = peeled.map(bare);
  const list = raw.map((w) => w.split(LIST).map((one) => expand(one, shell, values)));
  const words = list.map((w) => w.join(LIST));
  const say = (...given: string[]): Translated => ({ words: given, shown });
  const flat = (given: readonly string[]) => given.flatMap((w) => w.split(LIST));

  const first = words[0] ?? '';
  if (!first) return [];

  // `$x = 'dist'`: se recuerda. `$env:PATH = …`: cambia el entorno.
  if (shell === 'powershell' && raw[0]?.startsWith('$') && /^[+*/-]?=$/.test(words[1] ?? '')) {
    const name = raw[0]
      .slice(1)
      .replace(/^(script|global|local|private):/i, '')
      .toLowerCase();
    const env = /^env:(\w+)$/.exec(name)?.[1];
    if (env) return [{ ...say(`${env.toUpperCase()}=${words[2] ?? ''}`), why: 'entorno' }];
    if (words.length === 3 && words[1] === '=' && !words[2]?.includes(LIST))
      values.set(name, words[2] ?? '');
    else values.delete(name);
    return translate({ words: peeled.slice(2), from: simple.from }, shell, values).map((one) => ({
      ...one,
      shown,
    }));
  }
  if (shell === 'cmd' && /^set$/i.test(first))
    return /^\w+=/.test(words[1] ?? '')
      ? [{ ...say((words[1] ?? '').replace(/^\w+/, (n) => n.toUpperCase())), why: 'entorno' }]
      : [];
  if (/^(set-alias|sal|new-alias|nal|doskey)$/i.test(first)) return [{ ...say(), why: 'entorno' }];

  if (first.startsWith('[') || /^\$.*\.\w+$/.test(raw[0] ?? '')) return dotNet(words, say, shown);
  if (shell === 'powershell' && raw[0]?.startsWith('$')) {
    // Un `$x` a secas solo enseña su valor; `& $orden` lo ejecuta, y puede no saberse qué es.
    if (!called) return [];
    if (first.startsWith('$')) return words.length > 1 || first !== UNKNOWN ? [{ ...say(), why: 'no se ve' }] : []; // prettier-ignore
  }

  const inner = shellInvocation(flat(words));
  if (inner === 'escondida') return [{ ...say(), why: 'escondida' }];
  if (inner) return [{ ...say(), script: inner }];

  const program = programName(first);
  const args = words.slice(1);
  /** Un guion del proyecto que se llame igual que una orden (`.\\start.ps1`) no es esa orden. */
  const own = /[\\/].*\.(ps1|bat|cmd)$/i.test(first);
  const found = options(args);
  // En cmd y en los programas de consola, las opciones empiezan por «/».
  const console_ = shell === 'cmd' ? flat(slashOptions(args)) : null;
  // Lo que llega por la tubería, si no dice sobre qué trabaja.
  const piped = () => {
    if (!simple.from) return [];
    const [before] = translate(simple.from, shell, values);
    return before?.words[0] === 'cat'
      ? before.words.slice(1).filter((w) => !w.startsWith('-'))
      : [];
  };
  const rest = flat(args);

  switch (program) {
    case 'wsl':
      return [{ ...say(), why: 'otro sistema' }];
    case 'sc':
      // `sc` era Set-Content en el PowerShell antiguo; `sc.exe` lleva los servicios.
      return !/\.exe$/i.test(first) && shell === 'powershell' && !/^(create|config|delete|start|stop|failure|sd\w+)$/i.test(rest[0] ?? '') // prettier-ignore
        ? paths(found, 1).map((path) => say('>', path))
        : [say('launchctl')];
    case 'reg':
      return [/^query$/i.test(rest[0] ?? '') ? say('defaults', 'read') : say('defaults', 'write')];
    case 'certutil':
      if (/^[-/]hashfile$/i.test(rest[0] ?? '')) return [say('cat', rest[1] ?? '')];
      return [say(rest.some((a) => /^[-/](urlcache|verifyctl)/i.test(a)) ? 'curl' : 'security')];
    case 'robocopy':
    case 'xcopy':
      return [say('cp', ...slashOptions(rest).slice(0, 2))];
    case 'mklink':
      return [say('ln', ...slashOptions(rest))];
    case 'icacls':
    case 'cacls':
      return [say('chmod', 'x', rest[0] ?? '')];
    case 'takeown':
      return [say('chmod', 'x', ...rest.filter((_a, i) => /^\/f$/i.test(rest[i - 1] ?? '')))];
    case 'attrib':
      return [say('chmod', 'x', ...slashOptions(rest).filter((a) => !/^[+-]\w$/.test(a)))];
    case 'set-acl':
      return [say('chmod', 'x', ...paths(found, 1))];
    case 'findstr': {
      // Con `/c:` o `/g:`, lo que busca va en la opción y todo lo demás son archivos.
      const pattern = rest.some((a) => /^\/[cg]:/i.test(a)) ? 0 : 1;
      return [say('cat', ...slashOptions(rest).slice(pattern))];
    }
    case 'invoke-command':
    case 'icm':
      return value(found, ['computername', 'cn', 'hostname', 'session']).length > 0
        ? [say('ssh')]
        : [];
    case 'new-object':
      if (rest.some((a) => /webclient|httpclient|xmlhttp|winhttp/i.test(a))) return [say('curl')];
      return rest.some((a) => /^-com/i.test(a)) ? [{ ...say(), why: 'no se ve' }] : [];
    case 'py':
      return [say('python', ...rest)];
  }

  switch (own ? undefined : MEANS.get(program)) {
    case 'rm': {
      const recursive =
        shell === 'cmd'
          ? args.some((a) => /\/s/i.test(a) && /^(\/[a-z])+$/i.test(a))
          : has(found, 'recurse') || [...found.switches].some((s) => /^f?rf?$/.test(s));
      const named = console_ ?? paths(found, shell === 'cmd' ? 99 : 1);
      const targets = named.length > 0 ? named : piped();
      const one = say('rm', ...(recursive ? ['-r'] : []), ...targets);
      return named.length > 0 ? [one] : [{ ...one, why: 'muchos' }];
    }
    case 'write':
      return paths(found, 1).map((path) => say('>', path));
    case 'create': {
      const names = value(found, ['name']);
      const where = console_ ?? paths(found, program === 'mkdir' || program === 'md' ? 99 : 1);
      const made = names.length
        ? (where.length ? where : ['.']).flatMap((dir) => names.map((name) => `${dir}\\${name}`))
        : where;
      const link = value(found, ['itemtype', 'type']).some((t) => /link|junction/i.test(t));
      const points = [...value(found, ['value']), ...value(found, ['target'])];
      return made
        .map((path) => (REGISTRY.test(path) ? say('defaults', 'write') : say('>', path)))
        .concat(link ? [say('ln', ...points)] : []);
    }
    case 'archive':
      return [
        say('cat', ...value(found, PATHS), ...(found.plain[0] ?? [])),
        ...[...value(found, TARGETS), ...(found.plain[1] ?? [])].map((path) => say('>', path)),
      ];
    case 'cat':
      return [say('cat', ...(console_ ?? paths(found, 1)))];
    case 'grep':
      return [say('cat', ...value(found, PATHS), ...(found.plain[1] ?? []))];
    case 'mv':
    case 'cp': {
      const kind = MEANS.get(program) ?? '';
      const named = console_ ?? paths(found, 2);
      const onlyTarget = simple.from !== null && named.length < 2;
      // Un nombre nuevo es solo un nombre, no una ruta; pero si lo fuera, se mira.
      const all = [...named, ...value(found, ['newname']), ...(onlyTarget ? piped() : [])];
      return [say(kind, ...all)];
    }
    case 'cd': {
      const to = console_ ?? paths(found, 1);
      return to.length > 0 ? [say('cd', ...to)] : [];
    }
    case 'property': {
      const targets = paths(found, 1);
      if (targets.some((path) => REGISTRY.test(path))) return [say('defaults', 'write')];
      const env = targets.map((path) => /^env:[\\/]?(\w+)$/i.exec(path)?.[1]).find(Boolean);
      if (env) return [{ ...say(`${env.toUpperCase()}=`), why: 'entorno' }];
      return targets.map((path) => say('>', path));
    }
    case 'curl': {
      const output = [
        ...value(found, ['outfile']),
        ...value(found, ['destination']),
        ...rest.filter((_a, i) => /^(-o|--output)$/.test(rest[i - 1] ?? '')),
      ];
      return [say('curl', ...rest), ...output.map((path) => say('>', path))];
    }
    case 'start': {
      if (value(found, ['verb']).some((v) => /^runas/i.test(v))) return [say('sudo')];
      const target = [...value(found, ['filepath']), ...(console_ ?? found.plain.flat())];
      const given = value(found, ['argumentlist', 'args']).flatMap((a) => a.split(' '));
      const waits = has(found, 'wait', 2) || args.some((a) => /^\/(wait|w|b)$/i.test(a));
      const opened = target.filter((a) => a !== '' && a !== UNKNOWN).concat(given);
      const run = opened.length
        ? translate({ words: opened, from: null }, shell, values).map((one) => ({ ...one, shown }))
        : [];
      return waits && !args.some((a) => /^\/b$/i.test(a))
        ? run
        : [...run, { ...say(), why: 'segundo plano' }];
    }
    case 'iex': {
      const text = [...value(found, ['command']), ...found.plain.flat()].join(' ');
      return text && !text.includes('$')
        ? [{ ...say(), script: { shell: 'powershell', text } }]
        : [{ ...say(), why: 'no se ve' }];
    }
    case 'each':
      return /^(delete|kill|moveto|copyto)$/i.test(rest[0] ?? '')
        ? [{ ...say('rm', ...piped()), why: 'muchos' }]
        : [];
    case 'defaults':
      return [say('defaults', 'write')];
    case undefined:
      return [say(program, ...args.map((a) => a.split(LIST).join(',')))];
    default:
      return [say(MEANS.get(program) ?? program)];
  }
}

/** Las llamadas de .NET que leen, escriben o borran archivos: `[IO.File]::WriteAllText(…)`. */
function dotNet(
  words: readonly string[],
  say: (...words: string[]) => Translated,
  shown: string,
): Translated[] {
  const [, type = '', method = ''] = /^\[([\w.]+)\]::(\w+)$/.exec(words[0] ?? '') ?? [];
  const args = words.slice(1).flatMap((w) => w.split(LIST));
  if (/(^|\.)(File|Directory)$/i.test(type)) {
    const places = args.slice(0, /^(move|copy|replace)/i.test(method) ? 2 : 1);
    if (/^delete/i.test(method))
      return [say('rm', ...(/^true$/i.test(args[1] ?? '') ? ['-r'] : []), ...places)];
    if (/^(move|replace)/i.test(method)) return [say('mv', ...places)];
    if (/^copy/i.test(method)) return [say('cp', ...places)];
    if (/^(write|append|create|open(write)?$|set)/i.test(method))
      return places.map((path) => say('>', path));
    return [say('cat', ...places)];
  }
  if (/(^|\.)Environment$/i.test(type) && /^set/i.test(method))
    return args.length > 2 && !/^process$/i.test(args[2] ?? '')
      ? [say('defaults', 'write')]
      : [{ ...say(`${(args[0] ?? '').toUpperCase()}=`), why: 'entorno' }];
  if (
    /(^|\.)(Process|Assembly|ScriptBlock|Marshal)$/i.test(type) &&
    /^(start|load|create|unsafe)/i.test(method)
  )
    // prettier-ignore
    return [{ words: [], shown, why: 'no se ve' }];
  if (/webclient|httpclient|webrequest|sockets/i.test(type)) return [say('curl')];
  if (/registry/i.test(type)) return [say('defaults', 'write')];
  if (/\.(delete|moveto|copyto)$/i.test(words[0] ?? ''))
    return [{ words: [], shown, why: 'muchos' }];
  if (/\.(downloadstring|downloadfile|downloaddata|getstringasync)$/i.test(words[0] ?? ''))
    return [say('curl')];
  // `[string]$x = …` y demás conversiones: solo hacen cuentas.
  return [];
}

/** Quita lo que va delante de una orden: `return`, `else`, `if (…) {…}`, `. script`. */
function peelPowerShell(words: readonly string[]): string[] {
  let rest = [...words];
  // `[string]$x = …`: el tipo no cambia nada.
  if (/^\[[\w.[\]]+\]\$\w+$/.test(rest[0] ?? '')) rest[0] = (rest[0] ?? '').replace(/^.*\]/, '');
  while (
    rest.length > 0 &&
    (/^(return|else|elseif|if|do|try|catch|finally|while|until|switch|throw|function|filter|param|begin|process|end|\.|!|-not|\$\(\))$/i.test(
      rest[0] ?? '',
    ) ||
      (/^foreach$/i.test(rest[0] ?? '') && rest[1] === UNKNOWN && rest.length > 2))
  )
    rest = rest.slice(1);
  return rest;
}

/** Lo mismo en cmd: `@`, `call`, `if [not] exist x`, `for … do`. */
function peelCmd(words: readonly string[]): string[] {
  let rest = [...words];
  for (;;) {
    const first = (rest[0] ?? '').toLowerCase();
    if (first.startsWith('@')) rest = [(rest[0] ?? '').slice(1), ...rest.slice(1)].filter(Boolean);
    else if (first === 'call' || first === 'else' || first === 'do') rest = rest.slice(1);
    else if (first === 'for') return [];
    else if (first === 'rem' || first.startsWith('::')) return [];
    else if (first === 'if') {
      rest = rest.slice(1);
      while (/^(\/i|not)$/i.test(rest[0] ?? '')) rest = rest.slice(1);
      if (/^(exist|errorlevel|defined)$/i.test(rest[0] ?? '')) rest = rest.slice(2);
      else if (rest[0]?.includes('==')) rest = rest.slice(1);
      else rest = rest.slice(3);
    } else return rest;
  }
}
