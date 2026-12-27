import { expect, test } from '@playwright/test';
import { mockBridge } from './fixtures/bridge';

test.describe('aula', () => {
  test('fuera de la app de escritorio solo explica cómo abrirla', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('sin-escritorio')).toContainText('npm run app');
    await expect(page.getByLabel('Mensaje para el profesor')).toHaveCount(0);
  });

  test('el profesor va primero y los alumnos en su orden fijo, libres al empezar', async ({
    page,
  }) => {
    await mockBridge(page);
    await page.goto('/');
    await expect(page.getByRole('button', { name: /Profesor Búho/ })).toBeVisible();

    const seats = page.getByTestId('pupitres').getByRole('listitem');
    await expect(seats).toHaveCount(3);
    const order = await seats.evaluateAll((els) => els.map((el) => el.dataset['testid']));
    expect(order).toEqual(['alumno-claude-1', 'alumno-codex-1', 'alumno-codex-2']);
    for (const id of order) {
      await expect(page.getByTestId(id ?? '').getByTestId('estado-alumno')).toHaveText('Libre');
    }
    await expect(page.getByTestId('barra-estado')).toContainText('3 alumnos');
  });

  test('«¿Cómo va?» lo contesta el código, sin preguntar al profesor', async ({ page }) => {
    await mockBridge(page);
    await page.goto('/');
    await page.getByRole('button', { name: '¿Cómo va?' }).click();
    const chat = page.getByTestId('chat');
    await expect(chat).toContainText('Zorro: libre');
    await expect(chat).toContainText('Capibara: libre');
    const asked = await page.evaluate(
      () => (window as unknown as { __teacher: { prompt?: string }[] }).__teacher,
    );
    expect(asked.filter((a) => a.prompt)).toHaveLength(0);
  });

  test('sin proyecto elegido, el profesor pide que lo elijas', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('repo', 'ninguno'));
    await mockBridge(page);
    await page.goto('/');
    await expect(page.getByTestId('sin-profesor')).toContainText('Elige un proyecto');
    await expect(page.getByLabel('Mensaje para el profesor')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Abrir proyecto local' })).toBeVisible();
    // Tres pasos: con un CLI listo, toca elegir proyecto.
    await expect(page.getByTestId('bienvenida-codex')).toContainText('lista');
    await expect(page.getByTestId('paso-1')).toHaveAttribute('data-state', 'hecho');
    await expect(page.getByTestId('paso-2')).toHaveAttribute('data-state', 'ahora');
    await expect(page.getByTestId('paso-3')).toHaveAttribute('data-state', 'luego');
  });

  test('en la bienvenida, un CLI sin sesión dice cómo iniciarla', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('repo', 'ninguno');
      localStorage.setItem('sin-sesion', 'codex');
    });
    await mockBridge(page);
    await page.goto('/');
    const codex = page.getByTestId('bienvenida-codex');
    await expect(codex).toContainText('codex login');
    // Con el otro basta: el primer paso sigue hecho.
    await expect(page.getByTestId('paso-1')).toHaveAttribute('data-state', 'hecho');
    await page.evaluate(() => localStorage.removeItem('sin-sesion'));
    await page.getByRole('button', { name: 'Comprobar de nuevo' }).click();
    await expect(codex).toContainText('lista');
  });

  test('al contratar al primer profesor se ve que es el último paso', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('profe', 'ninguno'));
    await mockBridge(page);
    await page.goto('/');
    await expect(page.getByTestId('pasos').locator('[aria-current=step]')).toContainText(
      'Contrata a su profesor',
    );
  });

  test('al pulsar un alumno se ve con qué CLI trabaja, en solo lectura', async ({ page }) => {
    await mockBridge(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Pupitre 2: Capibara' }).click();
    await expect(page.getByTestId('cli-alumno')).toContainText('Codex CLI 0.174.0 · gpt-6.2-sol');
    await expect(page.getByTestId('transcripcion')).toContainText('Capibara está esperando');
    await expect(page.getByLabel('Mensaje para Capibara')).toHaveCount(0);
  });

  test('la pizarra tiene una sección por IA y está vacía al empezar', async ({ page }) => {
    await mockBridge(page);
    await page.goto('/');
    await page.getByRole('button', { name: /^Pizarra/ }).click();
    await expect(page.getByTestId('seccion-claude')).toBeVisible();
    await expect(page.getByTestId('seccion-codex')).toBeVisible();
    await expect(page.locator('[data-testid^="tarea-"]')).toHaveCount(0);
  });

  test('cada IA tiene su catálogo de retratos y se elige quién sale y en qué orden', async ({
    page,
  }) => {
    await mockBridge(page);
    await page.goto('/');
    // Los retratos son imágenes del propio repositorio, ya cargadas.
    const owl = page.locator('img[data-avatar="buho"]').first();
    await expect(owl).toBeVisible();
    expect(await owl.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(256);
    await expect(page.getByTestId('alumno-codex-1').locator('img')).toHaveAttribute(
      'data-avatar',
      'capibara',
    );

    await expect(page.getByRole('tablist', { name: 'Panel del proyecto' })).toBeVisible();
    await page.getByRole('button', { name: 'Elegir', exact: true }).click();
    // Eligiendo alumnos, el panel del proyecto se pliega para no confundir.
    await expect(page.getByRole('tablist', { name: 'Panel del proyecto' })).toHaveCount(0);
    const codex = page.getByTestId('orden-codex');
    await expect(codex.getByRole('listitem')).toHaveCount(10);
    await codex.getByRole('button', { name: 'Bajar Capibara' }).click();
    await expect(page.getByRole('button', { name: 'Pupitre 2: Mapache' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pupitre 3: Capibara' })).toBeVisible();
    // Uno de fuera entra en la lista y, subiéndolo, se sienta en el primer pupitre de Codex.
    await codex.getByRole('button', { name: 'Quitar Gato' }).click();
    await codex.getByRole('button', { name: 'Añadir Gato' }).click();
    for (let i = 0; i < 9; i++) await codex.getByRole('button', { name: 'Subir Gato' }).click();
    await expect(page.getByRole('button', { name: 'Pupitre 2: Gato' })).toBeVisible();
    await expect(codex.getByRole('button', { name: 'Subir Gato' })).toBeDisabled();

    // También arrastrando: Mapache al primer sitio, y uno de fuera de la lista a su hueco.
    await codex.getByTestId('animal-mapache').dragTo(codex.getByTestId('animal-gato'));
    await expect(page.getByRole('button', { name: 'Pupitre 2: Mapache' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pupitre 3: Gato' })).toBeVisible();
    await codex.getByRole('button', { name: 'Quitar Foca' }).click();
    await codex
      .getByRole('button', { name: 'Añadir Foca' })
      .dragTo(codex.getByTestId('animal-gato'));
    await expect(page.getByRole('button', { name: 'Pupitre 3: Foca' })).toBeVisible();
  });

  test('la página no tiene errores de consola ni de CSP', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));
    await mockBridge(page);
    await page.goto('/');
    await page.getByLabel('Mensaje para el profesor').fill('¿Cómo va?');
    await page.getByLabel('Mensaje para el profesor').press('Enter');
    await page.getByRole('button', { name: /^Pizarra/ }).click();
    await page.waitForTimeout(1500);
    expect(errors).toEqual([]);
  });
});
