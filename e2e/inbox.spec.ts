import { test, expect, type Page } from '@playwright/test';
import { mockBridge } from './fixtures/bridge';
import { busyRoom, openRoom } from './fixtures/room';
import type { ClassroomState, Task } from '../src/core/types';

/** Dos alumnos parados esperando un permiso: T2 (npm install zod) y T3 (npm run migrate). */
function twoRequests(): ClassroomState {
  const state = busyRoom();
  const [second, third] = [state.tasks[1], state.tasks[2]];
  if (!second?.permission || !third) throw new Error('Falta la tarea de prueba');
  third.interruption = null;
  third.permission = {
    ...second.permission,
    command: 'npm run migrate',
    reason: 'Hay que crear la tabla de sesiones.',
    what: 'Ejecutar las migraciones',
  };
  return state;
}

const saved = (page: Page, id: string) =>
  page.evaluate(
    (taskId) =>
      (JSON.parse(sessionStorage.getItem('aula') ?? '{}') as ClassroomState).tasks.find(
        (x: Task) => x.id === taskId,
      ),
    id,
  );

test('los permisos se aprueban y se deniegan desde «Pendientes», sin salir de la lista', async ({
  page,
}) => {
  await openRoom(page, twoRequests());
  await mockBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: /Pendientes ·/ }).click();
  const inbox = page.getByRole('dialog');
  const zod = inbox.getByTestId('permiso-T2');
  const migrate = inbox.getByTestId('permiso-T3');
  // Se decide con todo delante: la orden exacta y para qué la quiere.
  await expect(zod).toContainText('npm install zod');
  await expect(zod).toContainText('Hace falta para validar el formulario.');
  await expect(migrate).toContainText('npm run migrate');

  // Un doble clic responde solo a ese permiso, aunque la lista suba bajo el ratón.
  await zod.getByRole('button', { name: 'Aprobar' }).click();
  await migrate.getByRole('button', { name: 'Aprobar' }).dispatchEvent('click');
  await expect(zod).toHaveCount(0);
  await expect(migrate).toBeVisible();
  await expect(inbox).toBeVisible();
  await expect(inbox.getByRole('textbox').first()).toBeFocused();

  await page.waitForTimeout(600);
  await migrate.getByRole('button', { name: 'Denegar' }).click();
  await expect(migrate).toHaveCount(0);
  await expect(inbox.getByRole('button', { name: /Denegado · T3/ })).toBeVisible();
  await expect.poll(async () => (await saved(page, 'T3'))?.denied).toBe('Ejecutar las migraciones');
  expect((await saved(page, 'T2'))?.denied ?? null).toBeNull();
});

test('desde «Pendientes» también se da otra instrucción, y el título lleva al alumno', async ({
  page,
}) => {
  await openRoom(page, twoRequests());
  await mockBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: /Pendientes ·/ }).click();
  const inbox = page.getByRole('dialog');
  const zod = inbox.getByTestId('permiso-T2');
  await zod.getByRole('button', { name: 'Otra instrucción' }).click();
  const text = zod.getByLabel('Otra instrucción para el alumno');
  await text.fill('Usa valibot');
  await text.press('ArrowUp');
  await expect(text).toBeFocused();
  await zod.getByRole('button', { name: 'Enviar' }).click();
  await expect(zod).toHaveCount(0);

  await inbox.getByRole('button', { name: /Permiso · T3/ }).click();
  await expect(inbox).toHaveCount(0);
  await expect(page.getByTestId('transcripcion')).toContainText('npm run migrate');
});

test('inbox · English permission request', async ({ page }) => {
  await openRoom(page, twoRequests(), { 'chalk:idioma': 'en' });
  await mockBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: /Inbox ·/ }).click();
  const request = page.getByRole('dialog').getByTestId('permiso-T2');
  await expect(request.getByRole('button', { name: 'Approve' })).toBeVisible();
  await expect(request.getByRole('button', { name: 'Deny' })).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('right here');

  // Lo que queda apuntado en el registro también está en inglés.
  await request.getByRole('button', { name: 'Deny' }).click();
  await expect(request).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (JSON.parse(sessionStorage.getItem('aula') ?? '{}') as ClassroomState).log.at(-1)?.text,
      ),
    )
    .toMatch(/couldn't finish T2: You denied: /);
});

test('en la pizarra el permiso es una línea que abre «Pendientes»', async ({ page }) => {
  await openRoom(page, twoRequests());
  await mockBridge(page);
  await page.goto('/');
  await expect(page.getByTestId('panel-permisos')).toBeVisible();
  await page.keyboard.press('Control+2');
  const card = page.getByTestId('tarea-T3');
  await expect(card).toContainText('Pide permiso: Ejecutar las migraciones');
  await expect(card.getByRole('button', { name: 'Aprobar' })).toHaveCount(0);

  await card.getByRole('button', { name: 'Responder →' }).click();
  const request = page.getByRole('dialog').getByTestId('permiso-T3');
  await expect(request).toBeInViewport();
  await request.getByRole('button', { name: 'Aprobar' }).click();
  await expect(request).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(card).not.toContainText('Pide permiso');
});
