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
      'chooseRepo',
      'cliStatus',
      'confirmTask',
      'getRepo',
      'loadClassroom',
      'onAgentDone',
      'onAgentEvent',
      'saveClassroom',
      'startAgent',
      'stopAgent',
      'taskPatch',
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
    await app.close();
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
