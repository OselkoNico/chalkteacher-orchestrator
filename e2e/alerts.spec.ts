import { expect, test, type Page } from '@playwright/test';
import { mockBridge } from './fixtures/bridge';
import { busyRoom, openRoom } from './fixtures/room';

const names = ['Permission', 'Delivery', 'Failure', 'Denied', 'Interruption'];
const requested = (page: Page) =>
  page.evaluate(() => JSON.parse(sessionStorage.getItem('avisos') ?? 'null') as unknown);

test('avisos de escritorio: permiso y entrega de serie, y un «no» guardado se respeta', async ({
  page,
}) => {
  await openRoom(page, busyRoom(), { 'chalk:idioma': 'en' });
  await mockBridge(page);
  await page.goto('/');
  // La ventana pide los avisos en su idioma al guardar.
  await expect
    .poll(() => requested(page))
    .toEqual({ kinds: ['permiso', 'revision'], language: 'en' });

  await page.getByTestId('abrir-ajustes-escuela').click();
  const box = (name: string) => page.locator('#setting7').getByLabel(name, { exact: true });
  for (const [i, name] of names.entries()) await expect(box(name)).toBeChecked({ checked: i < 2 });
  await expect(page.getByLabel('Set quiet hours')).not.toBeChecked();

  await box('Permission').uncheck();
  await page.reload();
  await expect.poll(() => requested(page)).toEqual({ kinds: ['revision'], language: 'en' });
  await page.getByTestId('abrir-ajustes-escuela').click();
  await expect(box('Permission')).not.toBeChecked();
  await expect(box('Delivery')).toBeChecked();
  await expect(page.getByLabel('Set quiet hours')).not.toBeChecked();
});
