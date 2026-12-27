import { expect, test } from '@playwright/test';
import { mockBridge } from './fixtures/bridge';

/**
 * Lo que rodea al profesor: el saludo al director, su personalidad, las skills
 * del proyecto, el dictado y conectar un repositorio de GitHub. Con el puente
 * de mentira (e2e/fixtures/bridge.ts): nada llama a un modelo.
 */
type Pushed = Record<string, unknown>;
const pushed = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as unknown as { __teacher: Pushed[] }).__teacher);

test('al abrir, la app saluda al director con lo que le espera, y se cambia su nombre en Ajustes', async ({
  page,
}) => {
  await mockBridge(page);
  await page.goto('/');
  const greeting = page.getByTestId('saludo-director');
  await expect(greeting).toContainText(
    /(Buenos días|Buenas tardes|Buenas noches), director Osel\./,
  );
  await expect(greeting).toContainText('Todo en orden');

  await page.getByTestId('abrir-ajustes-escuela').click();
  const settings = page.getByTestId('ajustes-escuela');
  const name = settings.getByLabel('Tu nombre de director');
  await expect(name).toHaveValue('Osel');
  await name.fill('Osel Nicolás');
  await settings.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(settings).toContainText('Guardado.');
  expect(await pushed(page)).toContainEqual({ principal: 'Osel Nicolás' });

  // Cerrado, no vuelve hasta que abras la app otra vez.
  await page.getByRole('button', { name: /Profesor Búho/ }).click();
  await page.getByRole('button', { name: 'Cerrar el saludo' }).click();
  await expect(page.getByTestId('saludo-director')).toHaveCount(0);
});

test('la personalidad del profesor se elige en su rueda, y ahí se ven las skills del proyecto', async ({
  page,
}) => {
  await mockBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Ajustes del profesor' }).click();
  const settings = page.getByTestId('ajustes-profesor');
  await expect(settings.getByTestId('skills-profesor')).toContainText(
    'release-notes Write the release notes from merged PRs.',
  );
  await settings.getByLabel('Personalidad del profesor').selectOption('didactico');
  await settings.getByRole('button', { name: 'Guardar cambios' }).click();
  expect(await pushed(page)).toContainEqual({
    config: {
      animal: 'buho',
      provider: 'claude',
      model: 'opus',
      effort: 'media',
      personality: 'didactico',
    },
  });
});

test.describe('en un Mac', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36',
  });

  test('el micro empieza el dictado de macOS en la caja del profesor', async ({ page }) => {
    await mockBridge(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Dictar con la voz' }).click();
    await expect(page.getByLabel('Mensaje para el profesor')).toBeFocused();
    expect(await pushed(page)).toContainEqual({ dictation: true });
  });

  test('con Whisper listo, el micro graba y escribe lo transcrito en la caja', async ({ page }) => {
    await mockBridge(page);
    await page.addInitScript(() => localStorage.setItem('dictado', 'whisper'));
    await page.goto('/');
    const box = page.getByLabel('Mensaje para el profesor');
    await box.fill('Profe,');
    await page.getByRole('button', { name: 'Dictar con Whisper' }).click();
    await expect(page.getByText(/Grabando 0:0/)).toBeVisible();
    // Las barras se mueven con la voz (aquí, el pitido del micro de mentira).
    await expect
      .poll(() =>
        page.evaluate(() =>
          Number(
            document
              .querySelector<HTMLElement>('[class*="voice"]')
              ?.style.getPropertyValue('--nivel') ?? 0,
          ),
        ),
      )
      .toBeGreaterThan(0.1);
    await page.getByRole('button', { name: 'Terminar y transcribir' }).click();
    await expect(page.getByRole('status')).toContainText('Transcribiendo en tu ordenador… 0:00');
    await expect(page.getByRole('button', { name: 'Dictar con Whisper' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    await expect(box).toHaveValue('Profe, revisa la tarea tres');
    await expect(page.getByRole('status')).toHaveCount(0);
    expect(await pushed(page)).toContainEqual({ transcribe: true });
  });

  test('Esc descarta la grabación sin transcribir', async ({ page }) => {
    await mockBridge(page);
    await page.addInitScript(() => localStorage.setItem('dictado', 'whisper'));
    await page.goto('/');
    await page.getByRole('button', { name: 'Dictar con Whisper' }).click();
    await expect(page.getByText(/Grabando/)).toBeVisible();
    await page.getByLabel('Mensaje para el profesor').press('Escape');
    await expect(page.getByRole('button', { name: 'Dictar con Whisper' })).toBeVisible();
    expect(await pushed(page)).not.toContainEqual({ transcribe: true });
  });
});

test('en Ajustes se prepara Whisper: instalar whisper.cpp, bajar el modelo y elegir el dictado', async ({
  page,
}) => {
  await mockBridge(page);
  await page.goto('/');
  await page.getByTestId('abrir-ajustes-escuela').click();
  const dictation = page.getByTestId('ajustes-dictado');
  await expect(dictation.getByRole('radio', { name: /Whisper local/ })).toBeDisabled();
  await dictation.getByRole('button', { name: 'Instalar con Homebrew' }).click();
  await dictation.getByRole('button', { name: 'Bajar' }).first().click();
  expect(await pushed(page)).toEqual(
    expect.arrayContaining([{ installWhisper: true }, { downloadWhisper: 'large-v3-turbo-q5_0' }]),
  );

  await page.evaluate(() => localStorage.setItem('dictado', 'whisper'));
  await page.reload();
  await page.getByTestId('abrir-ajustes-escuela').click();
  await expect(dictation.getByRole('radio', { name: /Whisper local/ })).toBeChecked();
  await dictation.getByLabel('Idioma de lo que dictas').selectOption('es');
  expect(await pushed(page)).toContainEqual({
    saveDictation: { engine: null, language: 'es', model: 'large-v3-turbo-q5_0' },
  });
});

test('sin Mac no hay botón de dictado', async ({ page }) => {
  await mockBridge(page);
  await page.goto('/');
  await expect(page.getByLabel('Mensaje para el profesor')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Dictar con la voz' })).toHaveCount(0);
});

test('con tu cuenta de GitHub (vía gh) eliges uno de tus repos, o pegas una dirección', async ({
  page,
}) => {
  await mockBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Desde GitHub…' }).click();
  const form = page.getByTestId('clonar-github');
  await expect(form).toContainText('Conectado como OselkoNico (con gh)');
  const repos = form.getByRole('list', { name: 'Tus repositorios de GitHub' });
  await expect(repos.getByRole('button')).toHaveCount(2);
  const input = form.getByLabel('Repositorio de GitHub');
  await input.fill('porfo');
  await expect(repos.getByRole('button')).toHaveCount(1);
  await expect(repos).toContainText('privado');
  await input.fill('esto no');
  await expect(form).toContainText('Eso no parece un repositorio de GitHub.');
  await input.fill('chalk');
  await repos.getByRole('button', { name: /chalkteacher-orchestrator/ }).click();
  await expect(page.getByTestId('chat')).toContainText('clonado');
  expect(await pushed(page)).toContainEqual({
    cloneRepo: 'OselkoNico/chalkteacher-orchestrator',
    current: true,
  });

  // Pegar una dirección sigue valiendo, también por SSH con alias.
  await page.getByRole('button', { name: 'Desde GitHub…' }).click();
  await page
    .getByLabel('Repositorio de GitHub')
    .fill('git@github.com-personal:OselkoNico/chalkteacher-orchestrator.git');
  await page.getByRole('button', { name: 'Clonar y abrir…' }).click();
  await expect
    .poll(async () => (await pushed(page)).filter((p) => 'cloneRepo' in p).length)
    .toBe(2);
});

test('sin sesión en gh, dice cómo conectarla', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('github', 'sin-sesion'));
  await mockBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Desde GitHub…' }).click();
  await expect(page.getByTestId('clonar-github')).toContainText('gh auth login');
});

test('una charla que ya arrastra mucho contexto sigue en una sesión nueva con un resumen', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('contexto', 'grande'));
  await mockBridge(page);
  await page.goto('/');
  const input = page.getByLabel('Mensaje para el profesor');
  await input.fill('Quiero que el login funcione con Enter');
  await input.press('Enter');
  await expect(page.getByTestId('chat')).toContainText('contexto comprimido');
  await input.fill('y que avise si falla');
  await input.press('Enter');
  await expect(page.getByTestId('chat').locator('[data-from="tu"]')).toHaveCount(2);
  await expect.poll(async () => (await pushed(page)).filter((p) => 'prompt' in p).length).toBe(2);
  const asks = (await pushed(page)).filter((p) => 'prompt' in p) as {
    prompt: string;
    sessionId: string | null;
  }[];
  expect(asks[0]?.prompt).not.toContain('<resumen_de_la_charla>');
  // La segunda empieza de cero, con tus palabras literales en el resumen.
  expect(asks[1]?.sessionId).toBeNull();
  expect(asks[1]?.prompt).toContain('<resumen_de_la_charla>');
  expect(asks[1]?.prompt).toContain('Quiero que el login funcione con Enter');
});

test('lo que hace el profesor va con permiso de tocar skills, y su aviso dice «Aviso del profesor»', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('yo', 'si'));
  await mockBridge(page);
  await page.goto('/');
  const input = page.getByLabel('Mensaje para el profesor');
  await input.fill('Crea una skill para escribir saludos');
  await input.press('Enter');
  await expect(page.getByTestId('chat')).toContainText('Esta la hago yo como T1');
  const calls = await page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls);
  expect(calls[0]).toMatchObject({ taskId: 'T1', teacher: true });
  expect(JSON.stringify(calls[0])).toContain('puedes crear, cambiar y borrar skills');
  const notices = page.getByTestId('avisos');
  await expect(notices).toContainText('Aviso del profesor');
  await expect(notices).not.toContainText('Aviso de un alumno');
});

test('los comandos con barra: la lista al escribir «/», /clear, /model y /help sin gastar tokens', async ({
  page,
}) => {
  await mockBridge(page);
  await page.goto('/');
  const input = page.getByLabel('Mensaje para el profesor');
  const chat = page.getByTestId('chat');

  await input.fill('¿Cómo va?');
  await input.press('Enter');
  await expect(chat).toContainText('¿Cómo va?');

  // Al escribir «/» sale la lista de Claude Code, y se filtra al seguir escribiendo.
  await input.fill('/');
  const list = page.getByTestId('comandos');
  await expect(list.getByRole('option', { name: /\/clear/ })).toBeVisible();
  await expect(list.getByRole('option', { name: /\/effort/ })).toBeVisible();
  await input.fill('/cl');
  await expect(list.getByRole('option')).toHaveCount(1);
  // Esc la cierra sin borrar lo escrito.
  await input.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(input).toHaveValue('/cl');

  // Intro elige el comando y, como no lleva nada detrás, se ejecuta ya.
  await input.fill('/cle');
  await input.press('Enter');
  await expect(chat).not.toContainText('¿Cómo va?');
  await expect(chat).toContainText('Conversación nueva');
  await expect(input).toHaveValue('');

  // Tab completa un comando que admite algo detrás.
  await input.fill('/mo');
  await input.press('Tab');
  await expect(input).toHaveValue('/model ');
  await input.fill('/model sonnet');
  await input.press('Enter');
  await expect(chat).toContainText('Ahora pienso con sonnet');
  expect(await pushed(page)).toContainEqual({
    config: { animal: 'buho', provider: 'claude', model: 'sonnet', effort: 'media' },
  });

  await input.fill('/help');
  await input.press('Enter');
  await expect(chat).toContainText('Comandos de Claude Code que entiendo aquí');

  await input.fill('/login');
  await input.press('Enter');
  await expect(chat).toContainText('No conozco «/login» con Claude Code');

  // Ninguno ha llegado al modelo.
  const asked = await pushed(page);
  expect(asked.filter((p) => 'prompt' in p)).toHaveLength(0);
});

test('/resume abre las conversaciones anteriores', async ({ page }) => {
  await mockBridge(page);
  await page.goto('/');
  const input = page.getByLabel('Mensaje para el profesor');
  await input.fill('/resume');
  await input.press('Enter');
  await expect(page.getByTestId('historial')).toBeVisible();
});
