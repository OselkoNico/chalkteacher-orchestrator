import { expect, test, type Page } from '@playwright/test';
import { mockBridge } from './fixtures/bridge';
import { busyRoom, openRoom } from './fixtures/room';
import { stringsFor } from '../src/i18n';

const patches = (page: Page) =>
  page.evaluate(() => (window as unknown as { __patches: { taskId: string }[] }).__patches);

async function open(page: Page, settings: Record<string, string> = {}, room = busyRoom()) {
  await openRoom(page, room, settings);
  await mockBridge(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.getByTestId('revision-T1')).toBeVisible();
}

test.describe('revisión completa', () => {
  test('se abre con el diff de toda la entrega y al cerrar el panel sigue plegado', async ({
    page,
  }) => {
    await open(page);
    const review = page.getByTestId('revision-T1');
    const diff = page.getByTestId('diff-revision');
    await expect(diff).toHaveCount(0);
    expect(await patches(page)).toEqual([]);

    const button = review.getByRole('button', { name: 'Revisión completa' });
    await button.click();
    await expect(diff).toContainText('entrar();');
    expect(await patches(page)).toEqual([
      expect.objectContaining({ taskId: 'T1', index: -1, base: 'original', sha: '2'.repeat(40) }),
    ]);
    // Archivos a la izquierda, diff a la derecha.
    const file = review.getByRole('button', { name: 'src/login.test.ts', exact: true });
    const left = await file.boundingBox();
    const right = await diff.boundingBox();
    expect((left?.x ?? 0) + (left?.width ?? 0)).toBeLessThan(right?.x ?? 0);

    await page.getByRole('button', { name: /← Cerrar/ }).click();
    await expect(diff).toHaveCount(0);
    await expect(review.getByRole('button', { name: 'Ver cambios' })).toBeVisible();
    // El foco vuelve al botón con el que se abrió.
    await expect(button).toBeFocused();
  });

  test('si ya lo tenías abierto en el panel, no se pide otra vez ni se pliega al volver', async ({
    page,
  }) => {
    await open(page);
    const review = page.getByTestId('revision-T1');
    await review.getByRole('button', { name: 'Ver cambios' }).click();
    await expect(page.getByTestId('diff-revision')).toBeVisible();
    await review.getByRole('button', { name: 'Revisión completa' }).click();
    await expect(page.getByTestId('diff-revision')).toBeVisible();
    expect(await patches(page)).toHaveLength(1);
    await page.getByRole('button', { name: /← Cerrar/ }).click();
    await expect(page.getByTestId('diff-revision')).toBeVisible();
  });

  test('la siguiente entrega y otra versión traen su diff, pedido una sola vez', async ({
    page,
  }) => {
    const room = busyRoom();
    // T4 también entrega archivos, para ir de una a otra.
    const [first, , , other] = room.tasks;
    if (!first || !other) throw new Error('Faltan tareas de prueba');
    Object.assign(other, {
      files: first.files,
      changes: first.changes,
      checkpoints: first.checkpoints.map((p) => ({ ...p, sha: '9'.repeat(40) })).slice(0, 1),
    });
    await open(page, {}, room);
    await page
      .getByTestId('revision-T1')
      .getByRole('button', { name: 'Revisión completa' })
      .click();
    await expect(page.getByTestId('diff-revision')).toBeVisible();
    await page.getByRole('button', { name: /Siguiente revisión/ }).click();
    await expect(page.getByTestId('revision-T4').getByTestId('diff-revision')).toBeVisible();
    expect((await patches(page)).map((p) => p.taskId)).toEqual(['T1', 'T4']);

    await page.getByRole('button', { name: /Siguiente revisión/ }).click();
    const review = page.getByTestId('revision-T1');
    await expect(review.getByTestId('diff-revision')).toBeVisible();
    expect(await patches(page)).toHaveLength(3);
    // Volver a la primera versión: la app trae sola el diff de esa versión.
    await review.getByRole('button', { name: 'Volver aquí' }).click();
    await expect.poll(async () => (await patches(page)).length).toBe(4);
    await expect(review.getByTestId('diff-revision')).toBeVisible();
    expect((await patches(page)).at(-1)).toMatchObject({ taskId: 'T1', sha: '1'.repeat(40) });
  });

  test('los botones de decidir siempre a la vista, en grande y en estrecho', async ({ page }) => {
    await open(page, { diff: 'largo' });
    const review = page.getByTestId('revision-T1');
    await review.getByRole('button', { name: 'Revisión completa' }).click();
    const last = page.getByText('+const paso299 = 299;');
    await expect(last).toBeAttached();
    const decisions = ['Aprobar y confirmar', 'Pedir cambios', 'Descartar'];
    for (const [width, height] of [
      [1920, 1080],
      [1440, 900],
      [960, 600],
      [640, 600],
    ] as const) {
      await page.setViewportSize({ width, height });
      for (const target of [review.getByText('T1', { exact: true }), last]) {
        await target.scrollIntoViewIfNeeded();
        await expect(target).toBeInViewport();
        for (const name of decisions)
          await expect(review.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    }
    // En estrecho, una sola columna: el diff va debajo de los archivos.
    const file = await review
      .getByRole('button', { name: 'src/login.test.ts', exact: true })
      .boundingBox();
    const diff = await page.getByTestId('diff-revision').boundingBox();
    expect(diff?.y).toBeGreaterThan(file?.y ?? Infinity);

    // «Pedir cambios» abre su caja a la vista y guarda el borrador.
    await review.getByRole('button', { name: 'Pedir cambios' }).click();
    const box = review.getByRole('textbox', { name: /Capibara|Mapache/ });
    await expect(box).toBeInViewport();
    await box.fill('Falta el caso de Mayús + Intro');
    await page.getByRole('button', { name: /← Cerrar/ }).click();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(box).toHaveValue('Falta el caso de Mayús + Intro');
  });

  test('una entrega de solo informe enseña el informe, sin hueco para el diff', async ({
    page,
  }) => {
    await open(page);
    const review = page.getByTestId('revision-T4');
    await review.getByRole('button', { name: 'Revisión completa' }).click();
    await expect(review.getByText('El login ya funciona con Enter')).toBeInViewport();
    await expect(review.getByTestId('cambios-T4')).toHaveCount(0);
    await expect(review.getByRole('button', { name: 'Aprobar', exact: true })).toBeInViewport();
    expect(await patches(page)).toEqual([]);
  });

  test('si el diff falla se puede repetir, y una vista parcial pide confirmación', async ({
    page,
  }) => {
    await open(page, { diff: 'falla' });
    const review = page.getByTestId('revision-T1');
    await review.getByRole('button', { name: 'Revisión completa' }).click();
    const retry = review.getByRole('alert').filter({ hasText: 'git no responde' });
    await expect(retry).toBeVisible();
    await page.evaluate(
      (mark) => localStorage.setItem('diff', mark),
      stringsFor('es').system.git.diffCut,
    );
    await retry.click();
    await expect(page.getByTestId('diff-revision')).toBeVisible();
    await expect(retry).toHaveCount(0);
    await expect(review.getByText(/^Vista parcial/)).toBeVisible();

    const asked: string[] = [];
    page.on('dialog', (dialog) => {
      asked.push(dialog.message());
      void dialog.dismiss();
    });
    await review.getByRole('button', { name: 'Aprobar y confirmar' }).click();
    expect(asked).toEqual([expect.stringMatching(/^Vista parcial/)]);
    await expect(review).toBeVisible();
  });

  test('con la app en inglés, un diff cortado también avisa antes de aprobar', async ({ page }) => {
    await open(page, { 'chalk:idioma': 'en', diff: stringsFor('en').system.git.diffCut });
    const review = page.getByTestId('revision-T1');
    await review.getByRole('button', { name: 'Full review' }).click();
    await expect(page.getByTestId('diff-revision')).toBeVisible();
    await expect(review.getByText(/^Partial view/)).toBeVisible();
  });
});
