import { expect, test, type Locator, type Page } from '@playwright/test';
import { mockBridge } from './fixtures/bridge';
import { measureContrast } from './fixtures/contrast';
import { busyRoom, openRoom } from './fixtures/room';

/** Todo el texto de esa zona se lee: 4,5:1, o 3:1 si es letra grande. */
async function expectReadable(zone: Locator) {
  await expect(zone).toBeVisible();
  const texts = await measureContrast(zone);
  expect(texts.length).toBeGreaterThan(0);
  expect(texts.filter((t) => t.ratio < t.needed)).toEqual([]);
}

async function openLight(page: Page, room = busyRoom()) {
  // Sin transiciones: se mide el color final, no uno a medio camino.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openRoom(page, room, { 'chalk:light': '1' });
  await mockBridge(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.locator('html')).toHaveClass(/light/);
}

test.describe('tema claro', () => {
  test('el aula, un permiso y una tarea a medias se leen', async ({ page }) => {
    await openLight(page);
    await expectReadable(page.getByTestId('permiso-T2').first());
    await expectReadable(page.getByTestId('interrumpida-T3').first());
    await expectReadable(page.locator('body'));

    // Al decirle otra cosa, también la caja donde escribes y su botón.
    const asking = page.getByTestId('panel-permisos');
    await asking.getByRole('button', { name: 'Otra instrucción' }).click();
    await asking.getByRole('textbox').fill('Usa la que ya hay');
    await expectReadable(asking);
  });

  test('la bienvenida se lee', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('repo', 'ninguno');
      localStorage.setItem('sin-sesion', 'codex');
    });
    await openLight(page);
    await expectReadable(page.getByTestId('sin-profesor'));
  });

  test('un permiso en «Pendientes» se lee', async ({ page }) => {
    await openLight(page);
    await page.getByRole('button', { name: /Pendientes ·/ }).click();
    await expectReadable(page.getByRole('dialog').getByTestId('permiso-T2'));
  });

  test('la sesión de cada alumno se lee', async ({ page }) => {
    await openLight(page);
    for (const id of ['claude-1', 'codex-1', 'codex-2']) {
      await page
        .getByTestId('alumno-' + id)
        .getByRole('button')
        .click();
      await expect(page.getByTestId('transcripcion')).toBeVisible();
      await expectReadable(page.locator('body'));
    }
  });

  test('un informe con código y la revisión completa se leen', async ({ page }) => {
    await openLight(page);
    for (const id of ['T1', 'T4']) {
      const review = page.getByTestId('revision-' + id);
      await expectReadable(review);
      await review.getByRole('button', { name: 'Revisión completa' }).click();
      if (id === 'T1') await expect(page.getByTestId('diff-revision')).toBeVisible();
      await expectReadable(page.locator('body'));
      const approve = review.getByRole('button', { name: /^Aprobar/ });
      await approve.hover();
      await expectReadable(approve);
      await page.getByRole('button', { name: /← Cerrar/ }).click();
    }
  });

  test('la pizarra sigue oscura y con la tiza clara', async ({ page }) => {
    await openLight(page);
    await page.keyboard.press('Control+2');
    await expect(page.getByTestId('tarea-T1')).toBeVisible();
    await expectReadable(page.getByTestId('tarea-T2'));
    await expectReadable(page.getByTestId('tarea-T3'));
    await expectReadable(page.locator('body'));
  });

  test('una IA nueva con cualquier color se lee sin cambiar el color guardado', async ({
    page,
  }) => {
    const room = busyRoom();
    for (const color of ['#ffee58', '#ffffff', '#00e5ff', '#1a237e']) {
      const codex = room.providers.find((p) => p.id === 'codex');
      if (codex) codex.color = color;
      await page.addInitScript(() => sessionStorage.removeItem('aula'));
      await openLight(page, room);
      await expectReadable(page.getByTestId('pupitres'));
      await page.waitForTimeout(500);
      const saved = await page.evaluate(() => sessionStorage.getItem('aula') ?? '');
      expect(saved).toContain(color);
    }
  });
});
