import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  findCommand,
  ignoreProgramsInFolder,
  launchable,
  run,
  runCommand,
  shimTarget,
} from './command';

const NPM = 'C:\\Users\\o\\AppData\\Roaming\\npm';
const NODE = 'C:\\Program Files\\nodejs';
/** Lo que escribe npm en `codex.cmd`. */
const CODEX_CMD = `@ECHO off
GOTO start
:find_dp0
SET dp0=%~dp0
EXIT /b
:start
SETLOCAL
CALL :find_dp0

IF EXIST "%dp0%\\node.exe" (
  SET "_prog=%dp0%\\node.exe"
) ELSE (
  SET "_prog=node"
  SET PATHEXT=%PATHEXT:;.JS;=;%
)

endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*
`;
const CLAUDE_CMD = `@ECHO off
"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*
`;

/** Un Windows de mentira: sus archivos y lo que dicen sus `.cmd`. */
function windows(files: string[], texts: Record<string, string> = {}, path = `${NPM};${NODE}`) {
  return {
    platform: 'win32' as const,
    env: { PATH: path, USERPROFILE: 'C:\\Users\\o' },
    exists: (file: string) => files.includes(file),
    read: (file: string) => texts[file] ?? '',
  };
}

describe('encontrar programas', () => {
  it('en Mac y Linux, el primero del PATH; nunca en una carpeta relativa', () => {
    const lookup = {
      platform: 'linux' as const,
      env: { PATH: '.:/usr/bin:/opt/bin' },
      exists: (file: string) => ['codex', '/opt/bin/codex'].includes(file),
    };
    expect(findCommand('codex', lookup)).toBe('/opt/bin/codex');
    expect(findCommand('claude', lookup)).toBeNull();
    expect(launchable('codex', ['exec'], lookup)).toEqual({ command: 'codex', args: ['exec'] });
  });

  it('en Windows, el .exe o el .cmd, también donde lo deja su instalador', () => {
    const native = 'C:\\Users\\o\\.local\\bin\\claude.exe';
    expect(findCommand('claude', windows([native]))).toBe(native);
    expect(findCommand('codex', windows([`${NPM}\\codex.cmd`]))).toBe(`${NPM}\\codex.cmd`);
    expect(findCommand('codex', windows(['.\\codex.exe'], {}, '.'))).toBeNull();
  });
});

describe('lanzar un .cmd de npm sin cmd.exe', () => {
  it('se lanza su programa, con los argumentos tal cual', () => {
    const cmd = `${NPM}\\codex.cmd`;
    const js = `${NPM}\\node_modules\\@openai\\codex\\bin\\codex.js`;
    const lookup = windows([cmd, js, `${NODE}\\node.exe`], { [cmd]: CODEX_CMD });
    expect(launchable('codex', ['exec', 'a" & calc.exe & "'], lookup)).toEqual({
      command: `${NODE}\\node.exe`,
      args: [js, 'exec', 'a" & calc.exe & "'],
    });
  });

  it('vale si el programa es un .exe', () => {
    const cmd = `${NPM}\\claude.cmd`;
    const exe = `${NPM}\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`;
    expect(shimTarget(cmd, CLAUDE_CMD)).toBe(exe);
    expect(launchable('claude', ['-p'], windows([cmd, exe], { [cmd]: CLAUDE_CMD }))).toEqual({
      command: exe,
      args: ['-p'],
    });
  });

  it('el npm de Node, con su propio programa', () => {
    const cli = `${NODE}\\node_modules\\npm\\bin\\npm-cli.js`;
    const lookup = windows([`${NODE}\\npm.cmd`, cli, `${NODE}\\node.exe`]);
    expect(launchable('npm', ['view'], lookup)).toEqual({
      command: `${NODE}\\node.exe`,
      args: [cli, 'view'],
    });
  });

  it('un .cmd que no se entiende no se lanza', () => {
    const cmd = `${NPM}\\codex.cmd`;
    const lookup = windows([cmd], { [cmd]: '@echo off\r\ncalc.exe' });
    expect(launchable('codex', [], lookup)).toBeNull();
    expect(launchable('codex', [], windows([]))).toBeNull();
  });
});

describe('en este ordenador', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('lanza npm de verdad, también si es un .cmd', async () => {
    expect((await runCommand('npm', ['--version'])).stdout).toMatch(/^\d+\.\d+/);
    await expect(runCommand('no-existe-este-programa', [])).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it.runIf(process.platform === 'win32')(
    'un programa metido en el proyecto no suplanta al tuyo',
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'chalk-cmd-'));
      dirs.push(dir);
      copyFileSync(process.execPath, join(dir, 'git.exe'));
      const before = process.env['NoDefaultCurrentDirectoryInExePath'];
      ignoreProgramsInFolder();
      try {
        const { stdout } = await run('git', ['--version'], { cwd: dir });
        expect(stdout).toMatch(/^git version/);
      } finally {
        if (before === undefined) delete process.env['NoDefaultCurrentDirectoryInExePath'];
        else process.env['NoDefaultCurrentDirectoryInExePath'] = before;
      }
    },
  );
});
