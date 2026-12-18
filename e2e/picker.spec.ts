import { expect, test, type Locator } from '@playwright/test';
import { PICKER_SCRIPT } from '../electron/picker';

/**
 * El selector que el navegador de la app mete en la página, probado en un
 * Chromium de verdad: un clic elige un elemento (sin pulsarlo), un arrastre
 * elige una zona y Escape cancela.
 */
async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('No se ve en la página');
  return box;
}

const PAGE = `
  <style>body{margin:0;font:16px sans-serif} .card{margin:40px;padding:20px;width:300px;border:1px solid #ccc}</style>
  <div class="card" id="tarjeta">
    <h1 class="title">Ajustes</h1>
    <button class="primary big" data-testid="guardar" onclick="window.pulsado = true">Guardar</button>
    <ul><li>uno</li><li>dos</li></ul>
  </div>`;

test('un clic elige un elemento sin pulsarlo', async ({ page }) => {
  await page.setContent(PAGE);
  const picked = page.evaluate(PICKER_SCRIPT);
  const box = await boxOf(page.getByTestId('guardar'));
  await page.mouse.move(box.x + 5, box.y + 5);
  await page.mouse.move(box.x + 10, box.y + 10);
  await page.mouse.down();
  await page.mouse.up();
  const result = (await picked) as {
    kind: string;
    elements: { selector: string; text: string; html: string }[];
  };
  expect(result.kind).toBe('elemento');
  expect(result.elements[0]).toMatchObject({
    selector: '[data-testid="guardar"]',
    text: 'Guardar',
  });
  expect(result.elements[0]?.html).toContain('class="primary big"');
  // La página no ha recibido el clic y el selector no deja nada en ella.
  expect(await page.evaluate(() => (window as { pulsado?: boolean }).pulsado)).toBeUndefined();
  expect(await page.locator('[data-chalk-picker]').count()).toBe(0);
});

test('el selector es el más corto que lo encuentra solo a él', async ({ page }) => {
  await page.setContent(PAGE);
  const picked = page.evaluate(PICKER_SCRIPT);
  const box = await boxOf(page.locator('li').nth(1));
  await page.mouse.move(box.x + 3, box.y + 3);
  await page.mouse.down();
  await page.mouse.up();
  const result = (await picked) as { elements: { selector: string; text: string }[] };
  expect(result.elements[0]).toEqual(
    expect.objectContaining({ selector: 'li:nth-of-type(2)', text: 'dos' }),
  );
});

test('un arrastre elige una zona con lo que tiene dentro', async ({ page }) => {
  await page.setContent(PAGE);
  const picked = page.evaluate(PICKER_SCRIPT);
  const title = await boxOf(page.locator('h1'));
  const button = await boxOf(page.getByTestId('guardar'));
  await page.mouse.move(title.x - 4, title.y - 4);
  await page.mouse.down();
  await page.mouse.move(title.x + 100, title.y + 40, { steps: 4 });
  await page.mouse.move(
    Math.max(title.x + title.width, button.x + button.width) + 4,
    button.y + button.height + 4,
    { steps: 4 },
  );
  await page.mouse.up();
  const result = (await picked) as {
    kind: string;
    rect: { width: number; height: number };
    elements: { selector: string }[];
  };
  expect(result.kind).toBe('zona');
  expect(result.rect.width).toBeGreaterThan(100);
  expect(result.elements.map((e) => e.selector)).toEqual(['h1.title', '[data-testid="guardar"]']);
});

test('Escape cancela', async ({ page }) => {
  await page.setContent(PAGE);
  const picked = page.evaluate(PICKER_SCRIPT);
  await page.mouse.move(60, 60);
  await expect(page.locator('[data-chalk-picker]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  expect(await picked).toBeNull();
  expect(await page.locator('[data-chalk-picker]').count()).toBe(0);
});
