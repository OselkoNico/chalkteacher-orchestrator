import { expect, test } from '@playwright/test';
import { createClassroom } from '../src/core/classroom';
import { reducer } from '../src/core/engine';
import { mockBridge } from './fixtures/bridge';
import { openRoom } from './fixtures/room';

/** Dos tareas de Claude y una de Codex, listas para empezar al abrir la app. */
function readyRoom() {
  let state = createClassroom();
  const tasks = [
    ['claude', 'Mejorar los textos de error'],
    ['claude', 'Revisar la caducidad de la sesión'],
    ['codex', 'Escuchar Enter en el login'],
  ] as const;
  for (const [i, [providerId, title]] of tasks.entries())
    state = reducer(state, {
      type: 'createTask',
      now: Date.now(),
      input: {
        title,
        providerId,
        assignedAgentId: null,
        dependsOn: [],
        zone: 'zona-' + i,
        start: 'idea',
        scheduledAt: null,
      },
    });
  for (const task of state.tasks) task.status = 'lista';
  return state;
}

test('con Claude al límite sus tareas esperan al abrir, y «Empezar ya» se lo salta', async ({
  page,
}) => {
  await openRoom(page, readyRoom(), { limite: '7200' });
  await mockBridge(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: /^Pizarra/ }).click();

  const first = page.getByTestId('tarea-T1');
  const second = page.getByTestId('tarea-T2');
  await expect(page.getByTestId('tarea-T3')).toHaveAttribute('data-status', 'en_marcha');
  await expect(first).toHaveAttribute('data-status', 'bloqueada');
  await expect(first).toContainText(/Claude ha llegado al 95\s% de su límite; se reinicia/);
  await expect(second).toHaveAttribute('data-status', 'bloqueada');

  await first.getByRole('button', { name: 'Empezar ya' }).click();
  await expect(first).toHaveAttribute('data-status', 'en_marcha');
  await expect(second).toHaveAttribute('data-status', 'bloqueada');
});

test('con Claude sin sesión sus tareas esperan, y arrancan solas al iniciarla', async ({
  page,
}) => {
  await openRoom(page, readyRoom(), { 'sin-sesion': 'claude' });
  await mockBridge(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: /^Pizarra/ }).click();

  const first = page.getByTestId('tarea-T1');
  const second = page.getByTestId('tarea-T2');
  await expect(page.getByTestId('tarea-T3')).toHaveAttribute('data-status', 'en_marcha');
  await expect(first).toHaveAttribute('data-status', 'bloqueada');
  await expect(first).toContainText('Claude no tiene la sesión iniciada');
  await expect(second).toHaveAttribute('data-status', 'bloqueada');
  await page.screenshot({ path: 'test-results/espera-sin-sesion.png' });

  await first.getByRole('button', { name: 'Empezar ya' }).click();
  await expect(first).toHaveAttribute('data-status', 'en_marcha');
  await expect(second).toHaveAttribute('data-status', 'bloqueada');

  await page.evaluate(() => {
    localStorage.removeItem('sin-sesion');
    window.dispatchEvent(new Event('focus'));
  });
  await expect(second).not.toHaveAttribute('data-status', 'bloqueada');
});

test('al reiniciarse el límite, la tarea empieza sola', async ({ page }) => {
  await openRoom(page, readyRoom(), { limite: '6' });
  await mockBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: /^Pizarra/ }).click();
  const task = page.getByTestId('tarea-T1');
  await expect(task).toHaveAttribute('data-status', 'bloqueada');
  await expect(task).toHaveAttribute('data-status', 'en_marcha', { timeout: 15_000 });
});
