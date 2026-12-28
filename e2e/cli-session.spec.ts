import { expect, test } from '@playwright/test';
import { mockBridge } from './fixtures/bridge';

test('con las dos sesiones iniciadas, la barra no avisa y los ajustes lo dicen', async ({
  page,
}) => {
  await mockBridge(page);
  await page.goto('/');
  await page.getByTestId('abrir-ajustes-escuela').click();
  await expect(page.getByTestId('cli-codex')).toContainText('sesión iniciada');
  await expect(page.getByTestId('cli-claude')).toContainText('sesión iniciada');
  await expect(page.getByTestId('barra-estado')).not.toContainText('sin sesión');
});

test('Claude sin sesión: se avisa, se dice cómo iniciarla y se quita al volver', async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('visto')) localStorage.setItem('sin-sesion', 'claude');
    sessionStorage.setItem('visto', 'sí');
  });
  await mockBridge(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');

  const chip = page.getByTestId('sin-sesion-claude');
  await expect(chip).toHaveText('Claude sin sesión');
  await expect(page.getByTestId('sin-sesion-codex')).toHaveCount(0);

  await chip.click();
  await expect(page.getByTestId('cli-claude')).toContainText('sin sesión');
  await expect(page.getByTestId('iniciar-sesion-claude')).toContainText('claude auth login');
  await expect(page.getByTestId('iniciar-sesion-claude')).toBeInViewport();
  await expect(page.getByRole('button', { name: 'CLI instalados' })).toHaveAttribute(
    'aria-current',
    'location',
  );
  await page.screenshot({ path: 'test-results/sin-sesion.png' });

  // Inicias sesión en tu terminal y vuelves a la ventana.
  await page.evaluate(() => {
    localStorage.removeItem('sin-sesion');
    window.dispatchEvent(new Event('focus'));
  });
  await expect(chip).toHaveCount(0);
  await expect(page.getByTestId('cli-claude')).toContainText('sesión iniciada');
  await expect(page.getByTestId('iniciar-sesion-claude')).toHaveCount(0);
});

test('un alumno cuyo CLI no tiene sesión lo dice en su barra', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('sin-sesion', 'codex'));
  await mockBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Pupitre 2: Capibara' }).click();
  await expect(page.getByTestId('cli-alumno')).toContainText('Ejecuta «codex login»');
});

test('en Linux sin sandbox: se avisa y se dice cómo instalarlo', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('sandbox', 'missing'));
  await mockBridge(page);
  await page.goto('/');
  await page.getByTestId('sin-sandbox').click();
  await expect(page.getByTestId('sandbox-claude')).toContainText(
    'sudo apt install bubblewrap socat',
  );
  await page.screenshot({ path: 'test-results/sin-sandbox.png' });

  await page.evaluate(() => {
    localStorage.setItem('sandbox', 'blocked');
    window.dispatchEvent(new Event('focus'));
  });
  await expect(page.getByTestId('sandbox-claude')).toContainText('AppArmor');
});

test('en Windows: el sandbox de Codex se prepara con un botón', async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem('sandbox')) return;
    localStorage.setItem('sandbox', 'windows-setup');
    localStorage.setItem('permiso-windows', 'no');
  });
  await mockBridge(page);
  await page.goto('/');
  await expect(page.getByTestId('sin-sandbox')).toHaveText('Prepara el sandbox de Codex');
  await page.getByTestId('sin-sandbox').click();
  const note = page.getByTestId('sandbox-claude');
  await expect(note).toContainText('permiso de administrador');
  await page.screenshot({ path: 'test-results/windows-preparar.png' });

  // Dijiste que no a la ventana de Windows: se explica y se puede repetir.
  await page.getByTestId('preparar-sandbox').click();
  await expect(note).toContainText('canceled by the user');
  await page.evaluate(() => localStorage.setItem('permiso-windows', 'sí'));
  await page.getByTestId('preparar-sandbox').click();
  await expect(note).toContainText('Sí puede ser tu profesor');
  await expect(page.getByTestId('sin-sandbox')).toHaveCount(0);
});
