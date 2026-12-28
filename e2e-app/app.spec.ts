import { _electron as electron, expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DesktopBridge } from '../electron/ipc';
import { createClassroom } from '../src/core/classroom';
import { reducer } from '../src/core/engine';
import { openStore } from '../electron/store';

declare global {
  interface Window {
    chalk?: DesktopBridge;
  }
}

/**
 * Prueba la app de escritorio compilada (npm run package la deja en .vite/):
 * ventana aislada, IPC y guardado en SQLite al cerrar y reabrir.
 */
test('la app guarda el aula en SQLite y la recupera al reabrir', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'chalkteacher-app-'));
  const launch = () => electron.launch({ args: ['.', `--user-data-dir=${dataDir}`] });

  try {
    let app = await launch();
    let page = await app.firstWindow();
    await expect(page.getByRole('button', { name: /Profesor Búho/ })).toBeVisible();

    await app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
    });
    const choose = page.getByRole('button', { name: 'Abrir proyecto local' });
    await choose.click();
    await expect(choose).toBeVisible();
    await expect(page.getByTestId('sin-profesor')).toContainText('Codex');
    // La ventana no tiene Node ni nada más que el puente.
    expect(await page.evaluate(() => typeof (globalThis as { require?: unknown }).require)).toBe(
      'undefined',
    );
    expect(await page.evaluate(() => Object.keys(window.chalk ?? {}).sort())).toEqual([
      'about',
      'agentSnapshot',
      'answerAgent',
      'askTeacher',
      'browser',
      'cancelWhisperDownload',
      'chooseRepo',
      'cliStatus',
      'cliVersions',
      'cloneRepo',
      'closeTerminal',
      'confirmTask',
      'dictationStatus',
      'discardTask',
      'downloadWhisperModel',
      'getAwake',
      'getConversation',
      'getEditors',
      'getLevels',
      'getLimits',
      'getPrefs',
      'getPrincipal',
      'getRepo',
      'getTeacherConfig',
      'getTeacherMemory',
      'githubAccount',
      'installWhisper',
      'integrate',
      'listClassrooms',
      'listConversations',
      'listPorts',
      'loadClassroom',
      'microphoneAccess',
      'onAgentFeed',
      'onAwake',
      'onClis',
      'onDictation',
      'onLimits',
      'onNoticeClick',
      'onTeacherActivity',
      'onTerminalData',
      'onTerminalExit',
      'openClassroom',
      'openFile',
      'openLegal',
      'openPort',
      'openTerminal',
      'opinion',
      'readFile',
      'removeWhisperModel',
      'repoFiles',
      'resizeTerminal',
      'restoreCheckpoint',
      'retireTeacher',
      'saveClassroom',
      'saveConversation',
      'saveDictation',
      'setAwake',
      'setEditor',
      'setLanguage',
      'setLevels',
      'setPref',
      'setPrincipal',
      'setTeacherConfig',
      'setTeacherMemory',
      'setVacation',
      'setupSandbox',
      'startAgent',
      'startDictation',
      'stopAgent',
      'stopPort',
      'stopTeacher',
      'taskFiles',
      'taskPatch',
      'teacherModels',
      'teacherSkills',
      'teachersTaken',
      'transcribe',
      'updateCli',
      'writeFile',
      'writeTerminal',
    ]);

    // Arranca con el aula vacía, sin datos de ejemplo.
    await expect(page.getByTestId('pupitres').getByRole('listitem')).toHaveCount(3);
    await page.getByRole('button', { name: /Baúl de ideas/ }).click();
    await expect(page.locator('[data-testid^="tarea-"]')).toHaveCount(0);

    // Una idea guardada por el puente (sin profesor ni CLI: no gasta tokens).
    const withIdea = reducer(createClassroom(), {
      type: 'createTask',
      now: Date.now(),
      input: {
        title: 'probar el guardado',
        providerId: 'codex',
        assignedAgentId: null,
        dependsOn: [],
        zone: 'datos',
        start: 'idea',
        scheduledAt: null,
      },
    });
    await page.waitForTimeout(1000); // Que la ventana haya guardado ya su aula.
    await page.evaluate((state) => window.chalk?.saveClassroom(state), withIdea);
    await app.close();
    expect(existsSync(join(dataDir, 'chalkteacher.db'))).toBe(true);

    app = await launch();
    page = await app.firstWindow();
    await page.getByRole('button', { name: /Baúl de ideas/ }).click();
    await expect(page.getByTestId('tarea-T1')).toContainText('probar el guardado');

    // El IPC rechaza un estado que no pasa el esquema.
    const rejected = await page.evaluate(() =>
      window.chalk
        ?.saveClassroom({} as never)
        .then(() => 'guardado')
        .catch(() => 'rechazado'),
    );
    expect(rejected).toBe('rechazado');

    // Leer y guardar archivos: rutas fuera del repositorio o sin proyecto elegido, rechazadas.
    const files = await page.evaluate(async () => {
      const outcome = (p: Promise<unknown> | undefined) =>
        (p ?? Promise.reject(new Error('sin puente'))).then(
          () => 'leído',
          (error: unknown) => String(error),
        );
      return {
        outside: await outcome(window.chalk?.readFile({ path: '../secreto', taskId: null })),
        gitDir: await outcome(
          window.chalk?.writeFile({
            path: '.git/config',
            taskId: null,
            content: 'x',
            version: 'a'.repeat(64),
          }),
        ),
        noRepo: await outcome(window.chalk?.readFile({ path: 'README.md', taskId: null })),
      };
    });
    expect(files.outside).toContain('Ruta fuera del repositorio');
    expect(files.gitDir).toContain('Ruta fuera del repositorio');
    expect(files.noRepo).toContain('Elige primero el repositorio');
    await app.close();
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('un aviso de escritorio dice qué pasa y en qué tarea, y al pulsarlo lleva a ella', async () => {
  const { DEFAULT_TEACHER } = await import('../src/core/teacherBrain');
  const dataDir = mkdtempSync(join(tmpdir(), 'chalkteacher-app-'));
  const project = mkdtempSync(join(tmpdir(), 'chalkteacher-repo-'));
  const store = openStore(join(dataDir, 'chalkteacher.db'));
  store.setSetting('repo', project);
  store.setSetting('profesor:' + project, JSON.stringify(DEFAULT_TEACHER));
  store.setSetting('pref:notify:interrumpida', '1');
  let state = createClassroom();
  for (const title of ['Entrega de ayer', 'Cambiar el saludo'])
    state = reducer(state, {
      type: 'createTask',
      now: 1,
      input: {
        title,
        providerId: 'codex',
        assignedAgentId: null,
        dependsOn: [],
        zone: title,
        start: 'idea',
        scheduledAt: null,
      },
    });
  // T1 ya esperaba tu revisión; T2 estaba en marcha y al abrir se queda a medias.
  Object.assign(state.tasks[0] ?? {}, { status: 'en_revision', attempts: 1 });
  Object.assign(state.tasks[1] ?? {}, {
    status: 'en_marcha',
    attempts: 1,
    agentId: 'codex-1',
    sessionId: 'sesion-1',
  });
  Object.assign(state.agents.find((a) => a.id === 'codex-1') ?? {}, { currentTaskId: 'T2' });
  store.save(state);
  store.close();
  const app = await electron.launch({ args: ['.', `--user-data-dir=${dataDir}`] });
  try {
    // Aquí no hay centro de notificaciones: se apunta el aviso en vez de enseñarlo.
    await app.evaluate(({ Notification }) => {
      const shown: Electron.Notification[] = [];
      (globalThis as unknown as { __shown: Electron.Notification[] }).__shown = shown;
      Notification.isSupported = () => true;
      Notification.prototype.show = function () {
        shown.push(this);
      };
    });
    const page = await app.firstWindow();
    const shown = () =>
      app.evaluate(() =>
        (globalThis as unknown as { __shown: Electron.Notification[] }).__shown.map((n) => [
          n.title,
          n.body,
        ]),
      );
    // Solo lo nuevo: la entrega que ya estaba pendiente no vuelve a avisar.
    await expect.poll(shown).toEqual([['Se quedó a medias', 'T2 · Cambiar el saludo']]);

    await page.getByRole('button', { name: /Baúl de ideas/ }).click();
    await expect(page.getByTestId('interrumpida-T2')).toHaveCount(0);
    await app.evaluate(() => {
      const [notice] = (globalThis as unknown as { __shown: NodeJS.EventEmitter[] }).__shown;
      notice?.emit('click');
    });
    await expect(page.getByTestId('interrumpida-T2').first()).toBeVisible();
  } finally {
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(project, { recursive: true, force: true });
  }
});

test('la terminal real (node-pty) funciona en la app empaquetada', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'chalkteacher-app-'));
  const project = mkdtempSync(join(tmpdir(), 'chalkteacher-repo-'));
  const store = openStore(join(dataDir, 'chalkteacher.db'));
  store.setSetting('repo', project);
  store.close();
  const app = await electron.launch({ args: ['.', `--user-data-dir=${dataDir}`] });
  try {
    const page = await app.firstWindow();
    const opened = await page.evaluate(async () => {
      const bridge = window.chalk;
      if (!bridge) return 'sin puente';
      const seen: string[] = [];
      (window as unknown as { __seen: string[] }).__seen = seen;
      bridge.onTerminalData((m) => seen.push(m.data));
      const { cwd } = await bridge.openTerminal({ cols: 80, rows: 24 });
      await bridge.writeTerminal('echo "pty-$((40+2))"\r');
      return cwd;
    });
    expect(opened).toBe(project);
    await expect
      .poll(
        () => page.evaluate(() => (window as unknown as { __seen: string[] }).__seen.join('')),
        {
          timeout: 15_000,
        },
      )
      .toContain('pty-42');
  } finally {
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(project, { recursive: true, force: true });
  }
});

test('el navegador de la app abre tu servidor local, señala un elemento y no sale de tu ordenador', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'chalkteacher-app-'));
  const server = createServer((request, response) => {
    if (request.url === '/fuera') {
      response.writeHead(302, { Location: 'https://example.com/' });
      response.end();
      return;
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(
      '<body style="margin:0"><form class="login"><button class="primary" type="button" style="margin:40px;width:200px;height:60px">Entrar</button></form></body>',
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const app = await electron.launch({ args: ['.', `--user-data-dir=${dataDir}`] });
  try {
    const page = await app.firstWindow();
    const opened = await page.evaluate(async (port) => {
      const browser = window.chalk?.browser;
      if (!browser) throw new Error('sin puente');
      const result = await browser.open(`127.0.0.1:${port}`);
      await browser.setBounds({ x: 0, y: 60, width: 800, height: 500 });
      return result;
    }, port);
    expect(opened).toEqual({ ok: true, error: null });

    // La página no tiene Node ni el puente de la app.
    const view = async (code: string) =>
      app.evaluate(
        ({ webContents }, [code, port]) =>
          webContents
            .getAllWebContents()
            .find((wc) => wc.getURL().startsWith(`http://127.0.0.1:${port}`))
            ?.executeJavaScript(code),
        [code, port] as const,
      );
    expect(await view('typeof window.chalk + typeof window.require')).toBe('undefinedundefined');

    // Señalar: un clic de verdad en el botón (sin pulsarlo) y su captura.
    await page.evaluate(() => {
      (window as unknown as { __picked: unknown }).__picked = window.chalk?.browser.pick();
    });
    await page.waitForTimeout(300);
    await app.evaluate(({ webContents }, port) => {
      const wc = webContents
        .getAllWebContents()
        .find((w) => w.getURL().startsWith(`http://127.0.0.1:${port}`));
      if (!wc) throw new Error('No está la página');
      wc.sendInputEvent({ type: 'mouseMove', x: 100, y: 60 });
      wc.sendInputEvent({ type: 'mouseDown', x: 100, y: 60, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: 100, y: 60, button: 'left', clickCount: 1 });
    }, port);
    const picked = await page.evaluate(
      () =>
        (
          window as unknown as {
            __picked: Promise<{
              kind: string;
              elements: { selector: string }[];
              image: string | null;
            }>;
          }
        ).__picked,
    );
    expect(picked.kind).toBe('elemento');
    expect(picked.elements[0]?.selector).toBe('button.primary');
    expect(picked.image).toMatch(/^data:image\/png;base64,/);

    // Fuera de tu ordenador no se abre nada, ni escribiéndolo ni con una redirección.
    const outside = await page.evaluate(() => window.chalk?.browser.open('https://example.com'));
    expect(outside?.ok).toBe(false);
    expect(outside?.error).toContain('localhost');
    const redirected = await page.evaluate(
      (port) => window.chalk?.browser.open(`http://127.0.0.1:${port}/fuera`),
      port,
    );
    expect(redirected?.ok).toBe(false);
    expect(await view('location.href')).toBe(`http://127.0.0.1:${port}/`);
  } finally {
    await app.close();
    server.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('papelera en SQLite conserva un worktree y su checkpoint al reabrir Electron', async () => {
  const { execFileSync } = await import('node:child_process');
  const { createHash } = await import('node:crypto');
  const { readFileSync, writeFileSync } = await import('node:fs');
  const { prepareWorktree, snapshot } = await import('../electron/agents/git');
  const { DEFAULT_TEACHER } = await import('../src/core/teacherBrain');
  const root = mkdtempSync(join(tmpdir(), 'chalk-recovery-'));
  const project = join(root, 'repo');
  const dataDir = join(root, 'data');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(dataDir);
  mkdirSync(project);
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: project, encoding: 'utf8' }).trim();
  const launch = () => electron.launch({ args: ['.', `--user-data-dir=${dataDir}`] });
  let app: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.org');
    git('commit', '--allow-empty', '-qm', 'Initial');
    const branch = 'tarea/t1-recovery';
    const folder = join(
      dataDir,
      'worktrees',
      createHash('sha256').update(project).digest('hex').slice(0, 12),
      'T1',
    );
    await prepareWorktree(project, branch, folder);
    writeFileSync(join(folder, 'draft.txt'), 'pending');
    const point = await snapshot(folder, branch);
    const store = openStore(join(dataDir, 'chalkteacher.db'));
    store.setSetting('repo', project);
    store.setSetting('profesor:' + project, JSON.stringify(DEFAULT_TEACHER));
    const state = reducer(createClassroom(), {
      type: 'createTask',
      now: 1,
      input: {
        title: 'Recovery',
        providerId: 'codex',
        assignedAgentId: null,
        dependsOn: [],
        zone: 'test',
        start: 'idea',
        scheduledAt: null,
      },
    });
    const task = state.tasks[0];
    if (!task) throw Error();
    Object.assign(task, {
      status: 'en_revision',
      agentId: 'codex-1',
      branch,
      changes: [{ path: 'draft.txt', added: 1, removed: 0 }],
      files: ['draft.txt'],
      checkpoints: [{ ...point, at: 1, files: 1, added: 1, removed: 0, kind: 'entrega' }],
    });
    store.save(state);
    store.close();
    app = await launch();
    let page = await app.firstWindow();
    // En una pantalla pequeña (la de Windows en CI) el panel del proyecto va plegado.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByTestId('revision-T1').getByText('Descartar').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Papelera' }).click();
    await expect
      .poll(() =>
        page.evaluate(
          async () =>
            ((await window.chalk?.loadClassroom()) as ReturnType<typeof createClassroom> | null)
              ?.tasks[0]?.discarded,
        ),
      )
      .toBe(true);
    await app.close();
    app = await launch();
    page = await app.firstWindow();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByText('Papelera · 1').click();
    await page.getByRole('button', { name: /T1.*Deshacer descarte/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Deshacer descarte' }).click();
    await expect(page.getByTestId('revision-T1')).toContainText('draft.txt');
    expect(readFileSync(join(folder, 'draft.txt'), 'utf8')).toBe('pending');
    expect(git('for-each-ref', '--format=%(objectname)', 'refs/chalkteacher/checkpoints')).toBe(
      point.sha,
    );
    await page.getByTestId('revision-T1').getByText('Ver cambios').click();
    await expect(page.getByTestId('diff-revision')).toContainText('pending');
    git('branch', 'tarea/t2-test');
    await page.getByTestId('revision-T1').getByText('Descartar').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Papelera' }).click();
    const item = page.getByRole('button', { name: /T1.*Deshacer descarte/ });
    if (!(await item.isVisible())) await page.getByText('Papelera · 1').click();
    await item.click();
    await page.getByRole('button', { name: 'Eliminar definitivamente' }).dblclick();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText('Papelera · 1')).toHaveCount(0);
    expect(existsSync(folder)).toBe(false);
    expect(git('for-each-ref', '--format=%(refname)', 'refs/chalkteacher')).toBe('');
    expect(git('branch', '--list', 'tarea/*')).toContain('tarea/t2-test');
    expect(git('branch', '--list', branch)).toBe('');
  } finally {
    await app?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('dos aulas, revisión, gasto al reabrir y fusión local con confirmación simulada', async () => {
  const { execFileSync } = await import('node:child_process');
  const { createHash } = await import('node:crypto');
  const { readFileSync, writeFileSync } = await import('node:fs');
  const { prepareWorktree, snapshot } = await import('../electron/agents/git');
  const { DEFAULT_TEACHER } = await import('../src/core/teacherBrain');
  const root = mkdtempSync(join(tmpdir(), 'chalk-recovery-'));
  const project = join(root, 'repo');
  const dataDir = join(root, 'data');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(dataDir);
  mkdirSync(project);
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: project, encoding: 'utf8' }).trim();
  const launch = () => electron.launch({ args: ['.', `--user-data-dir=${dataDir}`] });
  let app: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.org');
    git('commit', '--allow-empty', '-qm', 'Initial');
    const branch = 'tarea/t1-recovery';
    const folder = join(
      dataDir,
      'worktrees',
      createHash('sha256').update(project).digest('hex').slice(0, 12),
      'T1',
    );
    await prepareWorktree(project, branch, folder);
    writeFileSync(join(folder, 'draft.txt'), 'pending');
    const point = await snapshot(folder, branch);
    const store = openStore(join(dataDir, 'chalkteacher.db'));
    store.setSetting('repo', project);
    store.setSetting('profesor:' + project, JSON.stringify(DEFAULT_TEACHER));
    const state = reducer(createClassroom(), {
      type: 'createTask',
      now: 1,
      input: {
        title: 'Recovery',
        providerId: 'codex',
        assignedAgentId: null,
        dependsOn: [],
        zone: 'test',
        start: 'idea',
        scheduledAt: null,
      },
    });
    const task = state.tasks[0];
    if (!task) throw Error();
    Object.assign(task, {
      status: 'en_revision',
      agentId: 'codex-1',
      branch,
      changes: [{ path: 'draft.txt', added: 1, removed: 0 }],
      files: ['draft.txt'],
      checkpoints: [{ ...point, at: 1, files: 1, added: 1, removed: 0, kind: 'entrega' }],
    });

    const initial = git('rev-parse', 'HEAD');
    const other = join(root, 'secondary');
    mkdirSync(other);
    store.setSetting('profesor:' + other, JSON.stringify({ ...DEFAULT_TEACHER, animal: 'oso' }));
    store.setSetting('vacaciones:' + other, '1');
    store.setSetting(
      'aula:' + other,
      JSON.stringify({ ...state, tasks: [{ ...task, title: 'Secondary delivery' }] }),
    );
    task.measurements = [
      {
        at: Date.now(),
        id: '1:0',
        agent: 'codex-1',
        usage: { inputTokens: 41, cachedTokens: 8, outputTokens: 7, costUsd: null },
      },
    ];
    store.save(state);
    store.close();
    app = await launch();
    let page = await app.firstWindow();
    await app.evaluate(({ Notification }) => {
      Notification.isSupported = () => false;
    });
    await page.evaluate(() => {
      localStorage.setItem('notify:revision', '1');
      localStorage.setItem('quiet:enabled', '0');
    });
    await page.getByRole('button', { name: /Baúl de ideas/ }).press('Enter');
    await page.getByText('Plantillas', { exact: true }).first().press('Enter');
    const template = page.locator('form.template');
    await template.locator('[name=title]').fill('Idea local segura');
    await template.getByRole('button', { name: 'Crear idea', exact: true }).press('Enter');
    const nextTask = page.getByTestId('tarea-T2');
    await expect(nextTask).toContainText('Idea local segura');
    await nextTask.getByRole('button', { name: 'Descartar' }).press('Enter');
    await page.getByRole('dialog').getByRole('button', { name: 'Papelera' }).press('Enter');
    await page.getByRole('button', { name: /Pendientes · 2/ }).click();
    await expect(page.getByRole('dialog')).toContainText('Secondary delivery');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /Recovery/ })
      .press('Enter');
    const review = page.getByTestId('revision-T1');
    await expect(page.getByTestId('diff-revision')).toContainText('+pending');
    await review.getByRole('button', { name: 'Aprobar y confirmar' }).press('Enter');
    await expect(review).toHaveCount(0);
    expect(git('rev-parse', 'HEAD')).toBe(initial);
    const commit = git('rev-parse', branch);
    expect(commit).not.toBe(initial);
    await expect
      .poll(() =>
        page.evaluate(
          async () =>
            ((await window.chalk?.loadClassroom()) as ReturnType<typeof createClassroom>)?.tasks[0]
              ?.approval?.commit,
        ),
      )
      .toBe(commit);
    await app.close();
    app = await launch();
    page = await app.firstWindow();
    await expect(page.getByRole('button', { name: /Pendientes · 1/ })).toBeVisible();
    const saved = await page.evaluate(
      async () => (await window.chalk?.loadClassroom()) as ReturnType<typeof createClassroom>,
    );
    expect(saved.tasks[0]?.measurements).toEqual(task.measurements);
    expect(saved.tasks[1]?.trashFrom).toBe('idea');
    await page.getByText('Papelera · 1').press('Enter');
    await page.getByRole('button', { name: /T2.*Deshacer descarte/ }).press('Enter');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Deshacer descarte' })
      .press('Enter');
    await page.getByRole('button', { name: /Baúl de ideas/ }).press('Enter');
    await expect(page.getByTestId('tarea-T2')).toContainText('Idea local segura');
    const inspect = () =>
      page.evaluate(
        ([project, commit]) => window.chalk?.integrate(project, 'T1', commit, 'inspect', 'es'),
        [project, commit] as const,
      );
    expect((await inspect())?.status).toBe('pending');
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
    });
    const result = await page.evaluate(
      ([project, commit]) => window.chalk?.integrate(project, 'T1', commit, 'merge', 'es'),
      [project, commit] as const,
    );
    expect(result?.status).toBe('integrated');
    expect((await inspect())?.status).toBe('integrated');
    // Fusión con su propio commit: el de la tarea queda como segundo padre.
    expect(git('rev-parse', 'HEAD^2')).toBe(commit);
    expect(readFileSync(join(project, 'draft.txt'), 'utf8')).toBe('pending');
  } finally {
    await app?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('avisa antes de abrir un proyecto que trae hooks de Claude Code', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'chalkteacher-app-'));
  const repo = realpathSync.native(mkdtempSync(join(tmpdir(), 'chalk-hooks-')));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  mkdirSync(join(repo, '.claude'));
  writeFileSync(join(repo, '.claude/settings.json'), JSON.stringify({ hooks: {} }));
  const app = await electron.launch({ args: ['.', `--user-data-dir=${dataDir}`] });
  try {
    const page = await app.firstWindow();
    const choose = async (response: number) => {
      await app.evaluate(
        ({ dialog }, [folder, answer]) => {
          dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
          dialog.showMessageBox = async () => ({ response: answer, checkboxChecked: false });
        },
        [repo, response] as const,
      );
      return page.evaluate(() => window.chalk?.chooseRepo(undefined, 'trasladar'));
    };
    expect(await choose(0)).toMatchObject({ path: null, error: null });
    expect(await choose(1)).toMatchObject({ path: repo, error: null });
  } finally {
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

test('los diálogos del sistema salen en el idioma de la ventana, también al reabrir', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'chalkteacher-app-'));
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'chalk-idioma-')));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  mkdirSync(join(repo, '.claude'));
  writeFileSync(join(repo, '.claude/settings.json'), JSON.stringify({ hooks: {} }));
  const launch = () => electron.launch({ args: ['.', `--user-data-dir=${dataDir}`] });
  let app = await launch();
  /** Los botones del aviso de los hooks, que se cancela. */
  const buttons = async () => {
    await app.evaluate(({ dialog }, folder) => {
      const seen = globalThis as unknown as { shown?: string[] | undefined };
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
      dialog.showMessageBox = async (...args: unknown[]) => {
        seen.shown = (args.at(-1) as { buttons: string[] }).buttons;
        return { response: 0, checkboxChecked: false };
      };
    }, repo);
    const page = await app.firstWindow();
    await page.evaluate(() => window.chalk?.chooseRepo(undefined, 'trasladar'));
    return app.evaluate(() => (globalThis as unknown as { shown?: string[] }).shown);
  };
  try {
    const page = await app.firstWindow();
    await expect(page.getByRole('button', { name: 'Abrir proyecto local' })).toBeVisible();
    expect(await buttons()).toEqual(['Cancelar', 'Abrir el proyecto']);
    await page.evaluate(() => localStorage.setItem('chalk:idioma', 'en'));
    await page.reload();
    await expect(page.getByRole('button', { name: 'Open local project' })).toBeVisible();
    expect(await buttons()).toEqual(['Cancel', 'Open project']);
    await app.close();
    // Lo que falla antes de que haya ventana también tiene que salir en inglés.
    expect(readFileSync(join(dataDir, 'idioma'), 'utf8')).toBe('en');
    app = await launch();
    expect(await buttons()).toEqual(['Cancel', 'Open project']);
  } finally {
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});
