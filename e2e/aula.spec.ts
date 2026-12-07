import { expect, test } from '@playwright/test';

test.describe('aula', () => {
  test('el profesor va primero y los alumnos en su orden fijo', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: /Profesor Búho/ })).toBeVisible();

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
      'Para revisar',
      { timeout: 15_000 },
    );
    const orderAfter = await seats.evaluateAll((els) => els.map((el) => el.dataset['testid']));
    expect(orderAfter).toEqual(orderBefore);
  });

  test('la tarea se prepara conversando con el profesor', async ({ page }) => {
    await page.goto('/');
    const input = page.getByLabel('Mensaje para el profesor');
    const say = async (text: string) => {
      await input.fill(text);
      await input.press('Enter');
    };
    await say('Nueva tarea: arreglar el login');
    await expect(page.getByTestId('borrador-tarea')).toContainText('qué hay que hacer');
    await say('Que el botón de entrar funcione con Enter y avise si falla.');
    await say('Las pruebas del login pasan.');
    await say('para Codex en login');
    await say('los que hagan falta');
    await say('nada');
    await say('normal');
    await expect(page.getByTestId('chat')).toContainText('¿La apunto en la pizarra?');
    await say('sí');

    const chat = page.getByTestId('chat');
    await expect(chat).toContainText('Apuntado en la pizarra: «arreglar el login»');
    await expect(page.getByTestId('borrador-tarea')).toHaveCount(0);

    await page.getByRole('button', { name: /Pizarra/ }).click();
    // Las fichas salen plegadas; el detalle se despliega.
    await expect(page.getByTestId('tarea-T6')).not.toContainText('avise si falla');
    await page.getByRole('button', { name: 'Ver detalles de T6' }).click();
    await expect(page.getByTestId('tarea-T6')).toContainText('avise si falla');
  });

  test('al pulsar un alumno se ve lo que hace y se le puede escribir', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Pupitre 2: Capibara' }).click();
    const transcript = page.getByTestId('transcripcion');
    await expect(transcript).toContainText('Empiezo T1');
    await expect(transcript).toContainText('src/portada/Hero.tsx');
    await expect(page.getByTestId('trabajando')).toBeVisible();

    const input = page.getByLabel('Mensaje para Capibara');
    await input.fill('Usa frases cortas');
    await input.press('Enter');
    await expect(transcript.locator('[data-from="tu"]')).toHaveText('Usa frases cortas');
    await expect(transcript).toContainText('lo tengo en cuenta para T1');
  });

  test('el panel del proyecto enseña archivos y deja aprobar', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('tab', { name: 'Proyecto' }).click();
    await expect(page.getByTestId('archivos-proyecto')).toContainText('src/portada/Hero.tsx');

    await page.getByRole('tab', { name: /Revisar/ }).click();
    const review = page.getByTestId('panel-revision');
    await expect(review.getByTestId('revision-T1')).toBeVisible({ timeout: 15_000 });
    await review.getByTestId('revision-T1').getByRole('button', { name: 'Aprobar' }).click();
    await expect(review.getByTestId('revision-T1')).toHaveCount(0);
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

  test('se puede añadir otra IA a la pizarra', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Pizarra/ }).click();
    await page.getByPlaceholder('p. ej. OpenCode').fill('OpenCode');
    await page.getByRole('button', { name: 'Añadir', exact: true }).click();
    await expect(page.getByTestId('seccion-opencode')).toBeVisible();
  });

  test('cada IA tiene su catálogo de retratos y se elige quién sale y en qué orden', async ({
    page,
  }) => {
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
    await page.goto('/');
    await page.getByLabel('Mensaje para el profesor').fill('¿Cómo va?');
    await page.getByLabel('Mensaje para el profesor').press('Enter');
    await page.getByRole('button', { name: /Pizarra/ }).click();
    await page.waitForTimeout(1500);
    expect(errors).toEqual([]);
  });
});
