import { language as windowLanguage, type Language } from '../i18n';

/**
 * Los motivos de la lista negra, dichos en el idioma de la app.
 *
 * blacklist.ts los escribe siempre en castellano y así se quedan: el código
 * los lee para clasificar una petición y son lo que se le contesta al alumno.
 * Aquí solo se traducen para enseñártelos, así que cambiar de idioma no puede
 * cambiar qué se bloquea ni qué se pregunta. Un motivo sin traducir sale en
 * castellano (y hace fallar reasons.test.ts).
 */
const ENGLISH: Record<string, string> = {
  'deja un proceso corriendo en segundo plano': 'leaves a process running in the background',
  'cambia qué programas o qué configuración usa la orden':
    'changes which programs or settings the command uses',
  'ejecuta un programa descargado sin verlo': 'runs a downloaded program without looking at it',
  'es una bomba de procesos': 'is a fork bomb',
  'demasiados shells anidados': 'nests too many shells',
  'pide ser administrador': 'asks for administrator rights',
  'toca el disco, el sistema o lo que se arranca solo':
    'touches the disk, the system or what starts on its own',
  'escribe directamente en discos': 'writes straight to disks',
  'se conecta a otras máquinas': 'connects to other machines',
  'toca tu llavero': 'touches your keychain',
  'cambia preferencias del sistema': 'changes system preferences',
  'borra carpetas enteras': 'deletes whole folders',
  'borra o ejecuta sobre muchos archivos de golpe':
    'deletes or runs something on many files at once',
  'escribe o borra en una ruta que no se sabe cuál es':
    'writes or deletes at a path that cannot be known beforehand',
  'ejecuta algo que no se puede ver antes': 'runs something that cannot be seen beforehand',
  'trabaja en otro sistema (WSL), fuera de su sandbox':
    'works in another system (WSL), outside its sandbox',
  'esconde la orden que ejecuta': 'hides the command it runs',
  'mataría todos tus programas': 'would kill all your programs',
  'descarga de internet': 'downloads from the internet',
  'descarga y ejecuta un paquete': 'downloads and runs a package',
  'instala dependencias o programas': 'installs dependencies or programs',
  'abre un servidor o un puerto (podría chocar con los tuyos)':
    'opens a server or a port (it could clash with yours)',
  'quiere leer fuera de su carpeta': 'wants to read outside its folder',
  'toca tus credenciales': 'touches your credentials',
  'toca la configuración o la sesión de las IAs': "touches the AIs' settings or session",
  'abre secretos del proyecto (.env)': 'opens project secrets (.env)',
  'toca los datos de Chalkteacher': "touches Chalkteacher's data",
  'git push lo haces tú': 'git push is yours to do',
  'el commit lo hace la app al aprobar': 'the app commits when you approve',
  'cambiar de rama lo decides tú': 'switching branches is your decision',
  'reescribe la historia de la rama': "rewrites the branch's history",
  'fusionar lo decides tú': 'merging is your decision',
  'mete commits en la rama': 'adds commits to the branch',
  'las etiquetas las pones tú': 'tags are yours to set',
  'cambia los remotos': 'changes the remotes',
  'cambia la configuración de git': 'changes the git settings',
  'las carpetas de las tareas las lleva la app': 'the app manages the task folders',
  'borra historia de git': 'deletes git history',
  'borra archivos sin preguntar': 'deletes files without asking',
  'descarga otros repositorios': 'downloads other repositories',
  'git sobre otra carpeta o con otra configuración':
    'uses git on another folder or with other settings',
  'las ramas las gestionas tú': 'branches are yours to manage',
  'borra cambios guardados': 'deletes stashed changes',
  'ejecuta otro programa a través de git': 'runs another program through git',
  'descarga de la red': 'downloads from the network',
  'git escribiría un archivo, ejecutaría otro programa o leería fuera':
    'would make git write a file, run another program or read outside',
  'consulta GitHub por la red': 'looks something up on GitHub',
  'actuar en GitHub lo haces tú': 'acting on GitHub is yours to do',
  'instala para todo el ordenador': 'installs for the whole computer',
  'instala dependencias': 'installs dependencies',
  'publica paquetes o toca tus credenciales': 'publishes packages or touches your credentials',
  'cambia la configuración del gestor de paquetes': "changes the package manager's settings",
  'instala versiones nuevas': 'installs new versions',
  'scripts que se llaman unos a otros demasiadas veces': 'has scripts calling each other too deep',
  'queda fuera de su carpeta': 'is outside its folder',
  'toca git por dentro': "touches git's internals",
  'son ganchos que se ejecutan al confirmar': 'contains hooks that run on commit',
  // Los del guardia (electron/agents/guard.ts).
  'quiere ejecutarse fuera de su sandbox': 'wants to run outside its sandbox',
  'quiere leer una página de internet': 'wants to read a web page',
};

/** Los que llevan un dato dentro. */
const PATTERNS: [RegExp, (...parts: string[]) => string][] = [
  [/^escribe fuera de su carpeta \((.*)\)$/s, (path) => `writes outside its folder (${path})`],
  [
    /^(\S+) fuera de su carpeta \((.*)\)$/s,
    (program, path) => `uses ${program} outside its folder (${path})`,
  ],
  [
    /^el script «([^»]*)» (?:de package\.json )?(.*)$/s,
    (name, reason) => `runs the “${name}” script from package.json, which ${english(reason ?? '')}`,
  ],
  [/^de package\.json (.*)$/s, (reason) => english(reason)],
  [
    /^(\S+) también tiene cambios sin aprobar en este archivo$/,
    (task) => `${task} also has unapproved changes in this file`,
  ],
];

function english(reason: string): string {
  if (Object.hasOwn(ENGLISH, reason)) return ENGLISH[reason] ?? reason;
  for (const [pattern, say] of PATTERNS) {
    const match = pattern.exec(reason);
    if (match) return say(...match.slice(1));
  }
  return reason;
}

/** El motivo, para enseñártelo. En la ventana, en su idioma; el proceso principal pasa el suyo. */
export function reasonText(reason: string, language: Language = windowLanguage): string {
  return language === 'en' ? english(reason) : reason;
}
