import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  folderReachable,
  setupWindowsSandbox,
  windowsSandboxArgs,
  windowsSandboxFromToml,
  windowsSandboxReady,
} from './codexSandbox';

const dirs: string[] = [];
function home(config: string | null, marker = false): string {
  const dir = mkdtempSync(join(tmpdir(), 'chalk-codex-'));
  dirs.push(dir);
  if (config !== null) writeFileSync(join(dir, 'config.toml'), config);
  if (marker) {
    mkdirSync(join(dir, '.sandbox'));
    writeFileSync(join(dir, '.sandbox', 'setup_marker.json'), '{}');
  }
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('el sandbox de Codex en Windows', () => {
  it('lee el que tengas en tu configuración', () => {
    expect(windowsSandboxFromToml('model = "x"\n[windows]\nsandbox = "mxc"\n')).toBe('mxc');
    expect(windowsSandboxFromToml('windows.sandbox = "elevated"')).toBe('elevated');
    expect(windowsSandboxFromToml('[otra]\nsandbox = "mxc"')).toBeNull();
  });

  it('siempre el completo, salvo que ya uses el más nuevo; fuera de Windows, nada', () => {
    const full = ['-c', 'windows.sandbox="elevated"'];
    expect(windowsSandboxArgs('win32', home(null))).toEqual(full);
    // El que no corta la red no vale, aunque lo tengas puesto.
    expect(windowsSandboxArgs('win32', home('[windows]\nsandbox = "unelevated"'))).toEqual(full);
    expect(windowsSandboxArgs('win32', home('[windows]\nsandbox = "mxc"'))).toEqual([]);
    expect(windowsSandboxArgs('darwin', home(null))).toEqual([]);
  });

  it('sabe si está preparado sin ponerlo en marcha', () => {
    expect(windowsSandboxReady(home(null))).toBe(false);
    expect(windowsSandboxReady(home(null, true))).toBe(true);
    expect(windowsSandboxReady(home('[windows]\nsandbox = "mxc"'))).toBe(true);
  });

  it('al prepararlo, manda la marca de Codex y no lo que diga la orden', async () => {
    const run = () => Promise.resolve({ stdout: 'listo', stderr: '' });
    expect(await setupWindowsSandbox(run, () => true)).toEqual({ ok: true, output: 'listo' });
    const refused = () =>
      Promise.reject(Object.assign(new Error('falló'), { stdout: '', stderr: 'canceled by user' }));
    expect(await setupWindowsSandbox(refused, () => false)).toEqual({
      ok: false,
      output: 'canceled by user',
    });
  });

  it('espera a que llegue a la carpeta de la tarea', async () => {
    const answers = ['', '', 'LISTO\r\n'];
    let asked = 0;
    const run = () => Promise.resolve({ stdout: answers[asked++] ?? '', stderr: '' });
    const signal = new AbortController().signal;
    expect(await folderReachable('C:\\T1', signal, { run, wait: 0 })).toBe(true);
    expect(asked).toBe(3);
    const never = () => Promise.reject(new Error('no'));
    expect(await folderReachable('C:\\T1', signal, { run: never, wait: 0, tries: 2 })).toBe(false);
  });
});
