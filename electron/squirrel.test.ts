import { describe, expect, it } from 'vitest';
import { installerStep } from './squirrel';

const EXE = 'C:\\Users\\o\\AppData\\Local\\Chalkteacher\\app-1.1.0\\Chalkteacher.exe';
const UPDATE = 'C:\\Users\\o\\AppData\\Local\\Chalkteacher\\Update.exe';
const step = (arg?: string) => installerStep(arg ? [EXE, arg] : [EXE], EXE, 'win32');

describe('el instalador de Windows', () => {
  it('crea los accesos directos al instalar y los quita al desinstalar', () => {
    const create = { command: UPDATE, args: ['--createShortcut=Chalkteacher.exe'] };
    expect(step('--squirrel-install')).toEqual(create);
    expect(step('--squirrel-updated')).toEqual(create);
    expect(step('--squirrel-uninstall')).toEqual({
      command: UPDATE,
      args: ['--removeShortcut=Chalkteacher.exe'],
    });
    expect(step('--squirrel-obsolete')).toBeNull();
  });

  it('lo demás es un arranque normal', () => {
    expect(step()).toBeUndefined();
    expect(step('--squirrel-firstrun')).toBeUndefined();
    expect(installerStep([EXE, '--squirrel-install'], EXE, 'linux')).toBeUndefined();
  });
});
