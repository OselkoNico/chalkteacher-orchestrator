import { _electron as electron, expect, test } from '@playwright/test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DesktopBridge } from '../electron/ipc';
import { createClassroom } from '../src/core/classroom';
import { reducer } from '../src/core/engine';
import { openStore } from '../electron/store';

declare global {
  interface Window {
    chalk?: DesktopBridge;
  }
}

/**
 * Prueba la app de escritorio compilada (npm run package la deja en .vite/):
 * ventana aislada, IPC y guardado en SQLite al cerrar y reabrir.
 */
test('la app guarda el aula en SQLite y la recupera al reabrir', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'chalkteacher-app-'));
  const launch = () => electron.launch({ args: ['.', `--user-data-dir=${dataDir}`] });

  try {
    let app = await launch();
    let page = await app.firstWindow();
    await expect(page.getByRole('button', { name: /Profesor Búho/ })).toBeVisible();

    // La ventana no tiene Node ni nada más que el puente.
    expect(await page.evaluate(() => typeof (globalThis as { require?: unknown }).require)).toBe(
      'undefined',
    );
    expect(await page.evaluate(() => Object.keys(window.chalk ?? {}).sort())).toEqual([
      'agentSnapshot',
      'answerAgent',
      'askTeacher',
      'chooseRepo',
      'cliStatus',
      'cliVersions',
      'closeTerminal',
      'confirmTask',
      'discardTask',
      'getAwake',
      'getConversation',
      'getEditors',
      'getLevels',
      'getLimits',
      'getRepo',
      'getTeacherConfig',
      'getTeacherMemory',
      'listClassrooms',
      'listConversations',
      'listPorts',
      'loadClassroom',
      'onAgentFeed',
      'onAwake',
      'onLimits',
      'onTeacherActivity',
      'onTerminalData',
      'onTerminalExit',
      'openClassroom',
      'openFile',
      'openPort',
      'openTerminal',
      'readFile',
      'repoFiles',
      'resizeTerminal',
      'restoreCheckpoint',
      'retireTeacher',
      'saveClassroom',
      'saveConversation',
      'setAwake',
      'setEditor',
      'setLevels',
      'setTeacherConfig',
      'setTeacherMemory',
      'setVacation',
      'startAgent',
      'stopAgent',
      'stopPort',
      'stopTeacher',
      'taskPatch',
      'teacherModels',
      'teachersTaken',
      'updateCli',
      'writeFile',
      'writeTerminal',
    ]);

    // Arranca con el aula vacía, sin datos de ejemplo.
    await expect(page.getByTestId('pupitres').getByRole('listitem')).toHaveCount(3);
    await page.getByRole('button', { name: /Baúl de ideas/ }).click();
    await expect(page.locator('[data-testid^="tarea-"]')).toHaveCount(0);

    // Una idea guardada por el puente (sin profesor ni CLI: no gasta tokens).
    const withIdea = reducer(createClassroom(), {
      type: 'createTask',
      now: Date.now(),
      input: {
        title: 'probar el guardado',
        providerId: 'codex',
        assignedAgentId: null,
        dependsOn: [],
        zone: 'datos',
        start: 'idea',
        scheduledAt: null,
      },
    });
    await page.waitForTimeout(1000); // Que la ventana haya guardado ya su aula.
    await page.evaluate((state) => window.chalk?.saveClassroom(state), withIdea);
    await app.close();
    expect(existsSync(join(dataDir, 'chalkteacher.db'))).toBe(true);

    app = await launch();
    page = await app.firstWindow();
    await page.getByRole('button', { name: /Baúl de ideas/ }).click();
    await expect(page.getByTestId('tarea-T1')).toContainText('probar el guardado');

    // El IPC rechaza un estado que no pasa el esquema.
    const rejected = await page.evaluate(() =>
      window.chalk
        ?.saveClassroom({} as never)
        .then(() => 'guardado')
        .catch(() => 'rechazado'),
    );
    expect(rejected).toBe('rechazado');

    // Leer y guardar archivos: rutas fuera del repositorio o sin proyecto elegido, rechazadas.
    const files = await page.evaluate(async () => {
      const outcome = (p: Promise<unknown> | undefined) =>
        (p ?? Promise.reject(new Error('sin puente'))).then(
          () => 'leído',
          (error: unknown) => String(error),
        );
      return {
        outside: await outcome(window.chalk?.readFile({ path: '../secreto', taskId: null })),
        gitDir: await outcome(
          window.chalk?.writeFile({
            path: '.git/config',
            taskId: null,
            content: 'x',
            version: 'a'.repeat(64),
          }),
        ),
        noRepo: await outcome(window.chalk?.readFile({ path: 'README.md', taskId: null })),
      };
    });
    expect(files.outside).toContain('Ruta fuera del repositorio');
    expect(files.gitDir).toContain('Ruta fuera del repositorio');
    expect(files.noRepo).toContain('Elige primero el repositorio');
    await app.close();
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('la terminal real (node-pty) funciona en la app empaquetada', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'chalkteacher-app-'));
  const project = mkdtempSync(join(tmpdir(), 'chalkteacher-repo-'));
  const store = openStore(join(dataDir, 'chalkteacher.db'));
  store.setSetting('repo', project);
  store.close();
  const app = await electron.launch({ args: ['.', `--user-data-dir=${dataDir}`] });
  try {
    const page = await app.firstWindow();
    const opened = await page.evaluate(async () => {
      const bridge = window.chalk;
      if (!bridge) return 'sin puente';
      const seen: string[] = [];
      (window as unknown as { __seen: string[] }).__seen = seen;
      bridge.onTerminalData((m) => seen.push(m.data));
      const { cwd } = await bridge.openTerminal({ cols: 80, rows: 24 });
      await bridge.writeTerminal('echo "pty-$((40+2))"\r');
      return cwd;
    });
    expect(opened).toBe(project);
    await expect
      .poll(
        () => page.evaluate(() => (window as unknown as { __seen: string[] }).__seen.join('')),
        {
          timeout: 15_000,
        },
      )
      .toContain('pty-42');
  } finally {
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(project, { recursive: true, force: true });
  }
});
