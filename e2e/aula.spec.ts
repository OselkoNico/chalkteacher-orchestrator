import { expect, test } from '@playwright/test';

test.describe('aula', () => {
  test('el profesor va primero y los alumnos en su orden fijo', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Profesor Búho' })).toBeVisible();

    const seats = page.getByTestId('pupitres').getByRole('listitem');
    await expect(seats).toHaveCount(3);
    const orderBefore = await seats.evaluateAll((els) => els.map((el) => el.dataset['testid']));
    expect(orderBefore).toEqual(['alumno-claude-1', 'alumno-codex-1', 'alumno-codex-2']);

    // Dos tareas independientes en marcha a la vez.
    await expect(page.getByTestId('alumno-claude-1').getByTestId('estado-alumno')).toHaveText(
      'Trabajando',
    );
    await expect(page.getByTestId('alumno-codex-1').getByTestId('estado-alumno')).toHaveText(
      'Trabajando',
    );

    // Claude entrega T2 y su pupitre sigue en el mismo sitio.
    await expect(page.getByTestId('alumno-claude-1').getByTestId('estado-alumno')).toHaveText(
      'Libre',
      { timeout: 15_000 },
    );
    const orderAfter = await seats.evaluateAll((els) => els.map((el) => el.dataset['testid']));
    expect(orderAfter).toEqual(orderBefore);
  });

  test('el chat con el profesor crea tareas y responde', async ({ page }) => {
    await page.goto('/');
    const input = page.getByLabel('Mensaje para el profesor');
    await input.fill('Nueva tarea: arreglar el login para Codex en login');
    await input.press('Enter');

    const chat = page.getByTestId('chat');
    await expect(chat).toContainText('Apuntado en la pizarra: «arreglar el login»');
    await page.getByRole('button', { name: '¿Cómo va?' }).click();
    await expect(chat.locator('[data-from="profesor"]').last()).toContainText('Zorro');

    await page.getByRole('button', { name: /Pizarra/ }).click();
    await expect(page.getByTestId('tarea-T6')).toBeVisible();
  });

  test('el panel del proyecto enseña archivos y deja aprobar', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('archivos-proyecto')).toContainText('src/portada/Hero.tsx');

    const review = page.getByTestId('panel-revision');
    await expect(review.getByTestId('panel-T1')).toBeVisible({ timeout: 15_000 });
    await review.getByTestId('panel-T1').getByRole('button', { name: 'Aprobar' }).click();
    await expect(review.getByTestId('panel-T1')).toHaveCount(0);
  });

  test('en la pizarra, la dependiente espera y arranca al aprobar', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Pizarra/ }).click();

    await expect(page.getByTestId('seccion-claude')).toBeVisible();
    await expect(page.getByTestId('seccion-codex')).toBeVisible();
    await expect(page.getByTestId('tarea-T3')).toHaveAttribute('data-status', 'bloqueada');

    const t1 = page.getByTestId('tarea-T1');
    await expect(t1).toHaveAttribute('data-status', 'en_revision', { timeout: 15_000 });
    await t1.getByRole('button', { name: 'Aprobar' }).click();
    await expect(t1).toHaveAttribute('data-status', 'terminada');
    await expect(page.getByTestId('tarea-T3')).toHaveAttribute('data-status', 'en_marcha');
  });

  test('el formulario crea una tarea y se puede añadir otra IA', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: '+ Nueva tarea' }).click();
    const form = page.getByRole('form', { name: 'Nueva tarea' });
    await form.locator('input[name="titulo"]').fill('Probar el formulario');
    await form.locator('select[name="ia"]').selectOption('codex');
    await form.locator('input[name="zona"]').fill('formulario');
    await form.getByRole('radio', { name: 'Idea para más adelante' }).check();
    await form.getByRole('button', { name: 'Escribir en la pizarra' }).click();

    await page.getByRole('button', { name: /Pizarra/ }).click();
    await expect(page.getByTestId('tarea-T6')).toHaveAttribute('data-status', 'idea');

    await page.getByPlaceholder('p. ej. OpenCode').fill('OpenCode');
    await page.getByRole('button', { name: 'Añadir', exact: true }).click();
    await expect(page.getByTestId('seccion-opencode')).toBeVisible();
  });

  test('la página no tiene errores de consola ni de CSP', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto('/');
    await page.getByLabel('Mensaje para el profesor').fill('¿Cómo va?');
    await page.getByLabel('Mensaje para el profesor').press('Enter');
    await page.getByRole('button', { name: /Pizarra/ }).click();
    await page.waitForTimeout(1500);
    expect(errors).toEqual([]);
  });
});
