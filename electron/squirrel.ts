import { spawn } from 'node:child_process';
import path from 'node:path';

/**
 * El instalador de Windows (Squirrel) abre la app un momento al instalarla,
 * actualizarla o quitarla: ahí se crean o se quitan sus accesos directos, y se
 * sale sin abrir ninguna ventana ni tocar tus aulas.
 */

/** El nombre con el que Squirrel firma sus accesos directos; los avisos salen a su nombre. */
export const WINDOWS_APP_ID = 'com.squirrel.Chalkteacher.Chalkteacher';

/** Qué pedirle al programa del instalador. undefined: es un arranque normal; null: solo salir. */
export function installerStep(
  argv: readonly string[],
  execPath: string,
  platform: NodeJS.Platform = process.platform,
): { command: string; args: string[] } | null | undefined {
  const step = argv[1];
  if (platform !== 'win32' || !step?.startsWith('--squirrel-')) return undefined;
  const command = path.win32.resolve(path.win32.dirname(execPath), '..', 'Update.exe');
  const exe = path.win32.basename(execPath);
  if (step === '--squirrel-install' || step === '--squirrel-updated') {
    return { command, args: [`--createShortcut=${exe}`] };
  }
  if (step === '--squirrel-uninstall') return { command, args: [`--removeShortcut=${exe}`] };
  // --squirrel-firstrun es ya la primera vez que se abre: arranca normal.
  return step === '--squirrel-obsolete' ? null : undefined;
}

export function runInstallerStep(
  step: { command: string; args: string[] } | null,
  done: () => void,
): void {
  if (!step) return done();
  const child = spawn(step.command, step.args, { detached: true, stdio: 'ignore' });
  child.on('error', done);
  child.on('close', done);
}
