import { expect, test, type Locator } from '@playwright/test';
import { mockBridge } from './fixtures/bridge';
import { busyRoom, openRoom } from './fixtures/room';

const PR = 'https://github.com/OselkoNico/chalkteacher-orchestrator/pull/123';

/** Nada de la tarjeta queda fuera de ella ni escondido tras un desplazamiento lateral. */
async function expectNothingCut(card: Locator) {
  const cut = await card.evaluate((element) => {
    const panel = element.parentElement?.getBoundingClientRect().right ?? 0;
    const right = element.getBoundingClientRect().right;
    return [element, ...element.querySelectorAll('*')]
      .filter(
        (x) =>
          x.getBoundingClientRect().right > Math.min(panel, right) + 0.5 ||
          (x.clientWidth > 0 && x.scrollWidth > x.clientWidth + 1),
      )
      .map((x) => `${x.tagName} ${(x.textContent ?? '').slice(0, 40)}`);
  });
  expect(cut).toEqual([]);
}

test('la tarjeta de una tarea aprobada cabe en «Revisar», con sus botones y la PR', async ({
  page,
}) => {
  await openRoom(page, busyRoom(), { modo: 'recorrido' });
  await mockBridge(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page
    .getByTestId('revision-T1')
    .getByRole('button', { name: 'Aprobar y confirmar' })
    .click();
  const card = page.getByTestId('aprobada-T1');
  await expect(card).toBeVisible();
  await card.locator('summary').click();
  await expectNothingCut(card);

  const step = (name: string) => card.getByRole('button', { name, exact: true });
  await step('Comparar').click();
  await expect(card.getByRole('status')).toContainText('2 files changed');
  await expectNothingCut(card);
  await step('Publicar').click();
  await step('PR borrador').click();
  await expect(card.getByRole('status')).toHaveText(PR);
  await expectNothingCut(card);

  // Un error largo tampoco la ensancha.
  await page.evaluate(() =>
    localStorage.setItem(
      'falla-git',
      'Se requiere un único destino origin de GitHub sin credenciales en la URL.',
    ),
  );
  await step('Publicar').click();
  await expect(card.getByRole('status')).toContainText('Se requiere un único destino');
  await expectNothingCut(card);
});
