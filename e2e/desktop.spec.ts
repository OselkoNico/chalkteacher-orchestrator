import { test, expect } from '@playwright/test';
import { mockBridge } from './fixtures/bridge';
import { createClassroom } from '../src/core/classroom';
import { reducer } from '../src/core/engine';

test('desktop · English views, keyboard and small window', async ({ page }) => {
  const now = Date.parse('2026-12-17T10:00:00Z');
  let state = createClassroom();
  for (const [index, title] of [
    'Handle Enter in the login form',
    'Add keyboard navigation tests',
    'Explain session expiry',
  ].entries()) {
    state = reducer(state, {
      type: 'createTask',
      now,
      input: {
        title,
        providerId: index === 1 ? 'claude' : 'codex',
        assignedAgentId: null,
        dependsOn: [],
        zone: 'ui',
        start: 'idea',
        scheduledAt: null,
      },
    });
  }
  const task = state.tasks[0];
  if (!task) throw Error();
  Object.assign(task, {
    status: 'en_revision',
    agentId: 'codex-1',
    branch: 'tarea/t1-login',
    files: ['src/login.ts'],
    changes: [{ path: 'src/login.ts', added: 1, removed: 1 }],
    attempts: 1,
    summary: 'The login form now handles Enter without a second submission.',
    doneWhen: 'Enter submits the login form exactly once.',
    checkpoints: [
      {
        sha: '1'.repeat(40),
        tree: '2'.repeat(40),
        files: 1,
        added: 1,
        removed: 1,
        at: now,
        kind: 'entrega',
      },
    ],
    checks: [{ command: 'npm test', ok: true, runs: 1 }],
  });
  state.log = [];
  await page.clock.setFixedTime(new Date(now));
  await page.addInitScript((data) => {
    localStorage.setItem('chalk:idioma', 'en');
    localStorage.setItem('modo', 'lento');
    sessionStorage.setItem('aula', JSON.stringify(data));
  }, state);
  await mockBridge(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const snap = async (name: string) => {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: 'test-results/' + name + '.png', animations: 'disabled' });
  };
  const review = page.getByTestId('revision-T1');
  await expect(review).toBeVisible();
  await snap('aula');
  await review.getByText('Full review').click();
  // A pantalla completa el diff ya está ahí, sin pedirlo.
  await expect(page.getByTestId('diff-revision')).toBeVisible();
  await snap('revision');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await review.getByRole('button', { name: 'Split', exact: true }).click();
  const diff = page.getByTestId('diff-revision');
  const removed = await diff.locator('[data-kind="quitada"]').first().boundingBox();
  const added = await diff.locator('[data-kind="añadida"]').first().boundingBox();
  expect(removed?.y).toBe(added?.y);
  expect(added?.x).toBeGreaterThan(removed?.x ?? Infinity);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(diff).toBeInViewport();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.keyboard.press('Control+2');
  await expect(page.getByTestId('tarea-T1')).toBeVisible();
  await snap('pizarra');
  await page.getByTestId('abrir-ajustes-escuela').click();
  await expect(page.getByTestId('idioma')).toBeVisible();
  await snap('ajustes');
  await page.getByLabel('Light theme').check();
  await page.getByLabel('Scale', { exact: true }).selectOption('1.25');
  await page.setViewportSize({ width: 960, height: 600 });
  await page.keyboard.press('Control+1');
  await expect(page.getByLabel('Message for the teacher')).toBeVisible();
  await expect(page.getByTestId('barra-estado')).toBeInViewport();
  await expect(page.getByLabel('Message for the teacher')).toBeInViewport();
  await snap('small');
  await page.getByTestId('abrir-navegador').click();
  await expect(page.getByTestId('navegador')).toBeVisible();
  await snap('browser-en');
});

test('dos aulas con T1, plantilla y dependencia sin lanzar la segunda tarea', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('otra-decision', '1');
    localStorage.setItem('modo', 'recorrido');
  });
  await mockBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: /Baúl de ideas/ }).press('Enter');
  await page.getByText('Plantillas', { exact: true }).first().press('Enter');
  const form = page.locator('form.template');
  await form.locator('[name=title]').fill('Login de prueba');
  await expect(form.locator('[name=depends]')).toBeHidden();
  await form.getByText('Opciones avanzadas').press('Enter');
  await form.locator('[name=request]').fill('Conservar Enter');
  await form.getByRole('button', { name: 'Crear idea' }).press('Enter');
  const first = page.getByTestId('tarea-T1');
  await expect(first).toContainText('Login de prueba');
  await form.locator('[name=title]').fill('Prueba dependiente');
  await form.locator('[name=depends]').fill('T1');
  await form.getByRole('button', { name: 'Crear idea' }).press('Enter');
  await expect(page.getByTestId('tarea-T2')).toContainText('Prueba dependiente');
  await expect(first).not.toContainText('Prueba dependiente');
  // Las ideas no llevan IA: se elige al mandarlas a la pizarra.
  await expect(first.getByRole('button', { name: /pizarra/i })).toBeDisabled();
  await first.getByRole('combobox', { name: 'Con qué IA' }).selectOption('codex');
  await first.getByRole('button', { name: /pizarra/i }).press('Enter');
  await page.keyboard.press('Control+1');
  await expect(page.getByTestId('revision-T1')).toBeVisible();
  await page.getByRole('button', { name: /Pendientes ·/ }).press('Enter');
  const inbox = page.getByRole('dialog');
  await expect(inbox).toContainText('Login de prueba');
  await expect(inbox).toContainText('/Users/osel/web');
  await expect(inbox).toContainText('Revisar el checkout');
  await inbox.getByRole('button', { name: /Login de prueba/ }).press('Enter');
  await page.setViewportSize({ width: 960, height: 600 });
  const review = page.getByTestId('revision-T1');
  // «Pendientes» abre la revisión completa, que ya trae el diff.
  await review.getByRole('button', { name: 'Comentar src/login.ts:2', exact: true }).press('Enter');
  await review.getByPlaceholder('Qué hay que cambiar aquí').fill('Usa ENTER');
  await review.getByRole('button', { name: 'Añadir' }).press('Enter');

  expect(
    await page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls.length),
  ).toBe(1);
  await review.getByRole('button', { name: 'Pedir cambios (1)' }).press('Enter');
  await review.getByRole('button', { name: /Devolver a/ }).press('Enter');
  await page.setViewportSize({ width: 1440, height: 900 });
  const checkpoints = review.getByTestId('puntos-de-control');
  await expect(checkpoints.getByRole('listitem')).toHaveCount(2);
  await review.getByRole('button', { name: 'Revisión completa' }).press('Enter');
  const base = review.getByLabel('Base de tarea');
  await base.focus();
  await base.press('e');
  await expect(base).toHaveValue('previous');
  await expect(page.getByTestId('diff-revision')).toBeVisible();
  await review.getByRole('button', { name: 'Aprobar y confirmar' }).press('Enter');
  await expect(page.getByTestId('aprobada-T1')).toContainText('git merge');
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Proyecto' })).toBeVisible();
  await page.keyboard.press('Control+2');
  await expect(page.getByTestId('tarea-T1')).toHaveAttribute('data-status', 'terminada');
  const restored = await page.evaluate(
    () =>
      JSON.parse(sessionStorage.getItem('aula') ?? 'null') as ReturnType<typeof createClassroom>,
  );
  expect(restored.tasks[0]?.measurements).toHaveLength(2);
  expect(restored.tasks[1]?.dependsOn).toEqual(['T1']);
});

for (const reverse of [true, false]) {
  test('login.ts conserva local, T1 y T2 · ' + reverse, async ({ page }) => {
    const state = createClassroom();
    const tasks = ['T1', 'T2'].map((id, i) => {
      const task = reducer(state, {
        type: 'createTask',
        now: 1,
        input: {
          title: id + ' login',
          providerId: 'codex',
          assignedAgentId: null,
          dependsOn: [],
          zone: id,
          start: 'idea',
          scheduledAt: null,
        },
      }).tasks[0];
      if (!task) throw Error('Tarea de prueba ausente');
      return Object.assign(task, {
        id,
        status: i ? 'en_revision' : 'en_marcha',
        sessionId: 'session-' + id,
        agentId: state.agents[i]?.id,
        branch: 'tarea/' + id.toLowerCase() + '-login',
        files: ['src/login.ts'],
        changes: [{ path: 'src/login.ts', added: 1, removed: 0 }],
      });
    });
    state.tasks = reverse ? tasks.reverse() : tasks;
    await page.addInitScript((data) => {
      sessionStorage.setItem('aula', JSON.stringify(data));
      localStorage.setItem('modo', 'lento');
      localStorage.setItem('multi-file', '1');
    }, state);
    await mockBridge(page);
    await page.goto('/');
    await page.getByRole('tab', { name: 'Proyecto' }).click();
    for (const name of ['T1', 'T2', 'Copia local']) {
      await page
        .getByTestId('archivos-proyecto')
        .getByRole('button', { name: 'src/login.ts' })
        .click();
      await expect(page.getByRole('dialog')).toContainText(name);
      await page
        .getByRole('dialog')
        .getByRole('button', { name: new RegExp(name) })
        .first()
        .click();
      await expect(page.getByTestId('vista-archivo')).toContainText('version-' + name);
    }
    await expect(page.locator('.fileTabs button')).toHaveCount(3);
    await page.locator('.fileTabs button').filter({ hasText: 'T1' }).click();
    await expect(page.getByTestId('vista-archivo')).toContainText('version-T1');
  });
}

test('ajustes claros, cierre visible y plantillas sin opciones secundarias a la vista', async ({
  page,
}) => {
  await mockBridge(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');
  const snap = async (name: string) => {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: 'test-results/' + name + '.png', animations: 'disabled' });
  };
  await page.getByRole('button', { name: /Baúl de ideas/ }).click();
  await page.getByText('Plantillas', { exact: true }).first().click();
  await expect(page.locator('.template [name=title]')).toBeVisible();
  await expect(page.locator('.template [name=gate]')).toBeHidden();
  await snap('ideas');
  await page.keyboard.press('Control+2');
  await expect(page.getByRole('button', { name: 'Buscar en la pizarra' })).toBeVisible();
  await snap('board');
  await page.getByRole('button', { name: 'Buscar en la pizarra' }).click();
  await page.getByLabel('Filtrar fichas').fill('ejemplo');
  await page.getByLabel('Filtrar fichas').press('Escape');
  await expect(page.getByLabel('Filtrar fichas')).toHaveCount(0);
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog');
  const search = dialog.getByRole('textbox').first();
  await search.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await expect(dialog).toBeVisible();
  await dialog.evaluate((el) => (el.scrollTop = el.scrollHeight));
  const close = dialog.getByRole('button', { name: 'Cerrar', exact: true });
  await expect(close).toBeInViewport();
  await snap('commands');
  await close.click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: /Pendientes ·/ }).click();
  await expect(dialog).toContainText('todas tus aulas');
  await close.click();
  await page.getByTestId('abrir-ajustes-escuela').click();
  await page.getByRole('navigation').getByRole('button', { name: 'Apariencia' }).click();
  await page.getByLabel('Desactivar animaciones').check();
  await expect(page.locator('html')).toHaveClass(/reduced/);
  await expect(page.getByLabel('Silenciar por horario')).not.toBeChecked();
  await page.getByLabel('Silenciar por horario').check();
  await expect(page.locator('#setting7 select').first()).toHaveValue('22');
  await expect(page.locator('#setting7 select').last()).toHaveValue('8');
  await snap('notifications');
  await page.reload();
  await page.getByTestId('abrir-ajustes-escuela').click();
  await expect(page.getByLabel('Desactivar animaciones')).toBeChecked();
  await expect(page.getByLabel('Silenciar por horario')).toBeChecked();
});

test('cadena T1 a T3 por teclado y gestos con movimiento reducido', async ({ page }) => {
  let state = createClassroom();
  for (const id of [1, 2, 3]) {
    state = reducer(state, {
      type: 'createTask',
      now: id,
      input: {
        title: 'Paso ' + id,
        providerId: 'codex',
        assignedAgentId: null,
        dependsOn: [],
        zone: 'ui',
        start: 'idea',
        scheduledAt: null,
      },
    });
  }
  state.tasks.forEach((x, i) =>
    Object.assign(x, {
      status: 'en_revision',
      agentId: state.agents[i]?.id,
      dependsOn: i ? ['T' + i] : [],
    }),
  );
  await page.addInitScript((data) => {
    localStorage.setItem('modo', 'lento');
    sessionStorage.setItem('aula', JSON.stringify(data));
  }, state);
  await mockBridge(page);
  await page.goto('/');
  const portrait = page.locator('[data-phase=para_revisar]').first();
  await expect(portrait).toHaveAttribute('data-visible', 'true');
  await expect
    .poll(() =>
      portrait.evaluate((el) =>
        Array.from(el.querySelectorAll('svg *')).some(
          (x) => getComputedStyle(x).animationName !== 'none',
        ),
      ),
    )
    .toBe(true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect
    .poll(() => portrait.evaluate((el) => el.getAnimations({ subtree: true }).length))
    .toBe(0);
  await page.keyboard.press('Control+2');
  await page.getByLabel('Agrupar por').selectOption('3');
  const graph = page.getByRole('navigation', { name: 'Cadena de tareas' });
  await graph.getByRole('button', { name: /T2 ·/ }).press('Enter');
  await expect(graph.getByRole('combobox')).toHaveValue('T2');
  // El foco pasa solo a la lista: hasta entonces, la tecla siguiente caería en ella.
  await expect(graph.getByRole('combobox')).toBeFocused();
  await graph.getByRole('button', { name: /T3 ·/ }).press('Enter');
  await expect(graph.getByRole('combobox')).toHaveValue('T3');
  await expect(graph.getByRole('combobox')).toBeFocused();
  await graph.getByRole('button', { name: /T2 ·/ }).press('Enter');
  await expect(graph.getByRole('combobox')).toHaveValue('T2');
});

test('una búsqueda tardía y un aviso antiguo no cambian el destino actual', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('slow-search', '1'));
  await mockBridge(page);
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Proyecto' })).toBeVisible();
  await page.keyboard.press('Control+p');
  const dialog = page.getByRole('dialog');
  const input = dialog.getByRole('textbox').first();
  await input.fill('previous');
  await page.waitForTimeout(200);
  await input.fill('newfile');
  await expect(dialog).toContainText('newfile.ts');
  await page.waitForTimeout(550);
  await expect(dialog).not.toContainText('previous.ts');
  await expect(dialog).toContainText('newfile.ts');
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.dispatchEvent(new Event('old-notice')));
  await expect(dialog).toContainText('Aviso resuelto o no disponible');
  await expect(page.getByTestId('panel-permisos')).toHaveCount(0);
});
test('el umbral se muestra una sola vez aunque se vuelva a abrir la bandeja', async ({ page }) => {
  const state = createClassroom();
  const now = Date.now();
  state.teacherUsage = [
    {
      id: 'one',
      agent: 'Profesor',
      at: now,
      usage: { inputTokens: 15, cachedTokens: 90, outputTokens: 5, costUsd: null },
    },
  ];
  await page.addInitScript((data) => {
    localStorage.setItem('modo', 'lento');
    localStorage.setItem('budget:/Users/osel/proyecto:0', '20');
    localStorage.setItem('budget:/Users/osel/proyecto:1', '21');
    sessionStorage.setItem('aula', JSON.stringify(data));
  }, state);
  await mockBridge(page);
  await page.goto('/');
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: 'Pendientes · 1' }).click();
    await expect(page.getByRole('dialog').getByText(/Límite de aviso alcanzado/)).toHaveCount(1);
    await page.keyboard.press('Escape');
  }
});
