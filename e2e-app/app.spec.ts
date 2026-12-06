import { _electron as electron, expect, test } from '@playwright/test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DesktopBridge } from '../electron/ipc';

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
      'askTeacher',
      'chooseRepo',
      'cliStatus',
      'confirmTask',
      'getRepo',
      'getTeacherConfig',
      'getTeacherMemory',
      'loadClassroom',
      'onAgentDone',
      'onAgentEvent',
      'onTeacherActivity',
      'openFile',
      'readFile',
      'repoFiles',
      'saveClassroom',
      'setTeacherConfig',
      'setTeacherMemory',
      'startAgent',
      'stopAgent',
      'stopTeacher',
      'taskPatch',
      'teacherModels',
      'teachersTaken',
      'writeFile',
    ]);

    // Una tarea nueva, preparada con el profesor.
    const input = page.getByLabel('Mensaje para el profesor');
    for (const text of [
      'nueva tarea: probar el guardado para Codex en datos',
      'Comprobar que el aula sobrevive a cerrar la app.',
      'La tarea sigue al reabrir.',
      'los que hagan falta',
      'nada',
      'poco',
      'sí',
    ]) {
      await input.fill(text);
      await input.press('Enter');
    }
    await page.getByRole('button', { name: /Pizarra/ }).click();
    await expect(page.getByTestId('tarea-T6')).toBeVisible();
    await page.waitForTimeout(1000); // Deja que se guarde.
    await app.close();
    expect(existsSync(join(dataDir, 'chalkteacher.db'))).toBe(true);

    app = await launch();
    page = await app.firstWindow();
    await page.getByRole('button', { name: /Pizarra/ }).click();
    await expect(page.getByTestId('tarea-T6')).toContainText('probar el guardado');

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
