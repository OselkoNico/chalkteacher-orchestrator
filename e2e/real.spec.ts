import { expect, test, type Page } from '@playwright/test';

/**
 * El camino de un alumno real en la interfaz, con un puente de escritorio de
 * mentira: el proceso principal (CLI, git) tiene sus propias pruebas.
 */
/** Un puente de escritorio de mentira, con un CLI que contesta solo. */
async function mockBridge(page: Page) {
  await page.addInitScript(() => {
    type Listener = (message: unknown) => void;
    const events: Listener[] = [];
    const done: Listener[] = [];
    const calls: unknown[] = [];
    (window as unknown as { __calls: unknown[] }).__calls = calls;
    // Lo que se le pregunta al profesor va aparte de lo que se manda a los alumnos.
    const teacher: unknown[] = [];
    (window as unknown as { __teacher: unknown[] }).__teacher = teacher;
    (window as unknown as { chalk: unknown }).chalk = {
      // En modo lento el aula se guarda en la pestaña, para comprobar qué pasa al reabrir.
      loadClassroom: () =>
        Promise.resolve(
          localStorage.getItem('modo') === 'lento'
            ? JSON.parse(sessionStorage.getItem('aula') ?? 'null')
            : null,
        ),
      saveClassroom: (state: unknown) => {
        if (localStorage.getItem('modo') === 'lento')
          sessionStorage.setItem('aula', JSON.stringify(state));
        return Promise.resolve();
      },
      getRepo: () => Promise.resolve('/Users/osel/proyecto'),
      chooseRepo: (current: unknown) => {
        teacher.push({ chooseRepo: current !== undefined });
        return Promise.resolve({
          path: '/Users/osel/otro',
          error: null,
          state: null,
          teacherMoved: true,
        });
      },
      cliStatus: () =>
        Promise.resolve({
          codex: { version: '0.174.0', model: 'gpt-6.2-sol' },
          claude: { version: '2.1.337', model: null },
        }),
      repoFiles: () =>
        Promise.resolve({
          files: ['README.md', 'src/login.ts'],
          total: 2,
          changed: ['src/login.ts'],
        }),
      // Sin editor elegido, abrir código pregunta con cuál; luego abre siempre ese.
      openFile: (path: string) => {
        teacher.push({ openFile: path, editor: localStorage.getItem('editor') });
        return Promise.resolve({
          chooseEditor: localStorage.getItem('editor')
            ? null
            : ['Zed', 'Visual Studio Code', 'Editor de texto del Mac'],
        });
      },
      getEditors: () =>
        Promise.resolve({
          installed: ['Zed', 'Visual Studio Code', 'Editor de texto del Mac'],
          chosen: localStorage.getItem('editor'),
        }),
      setEditor: (app: string) => {
        localStorage.setItem('editor', app);
        return Promise.resolve();
      },
      // Dos archivos: README.md sin cambios y src/login.ts cambiado desde el último commit.
      readFile: (source: { path: string; taskId: string | null }) => {
        teacher.push({ readFile: source });
        const files: Record<string, { content: string; original: string }> = {
          'README.md': { content: '# Proyecto\n', original: '# Proyecto\n' },
          'src/login.ts': {
            content: 'export function entrar() {\n  return true;\n}\n',
            original: 'export function entrar() {\n  return false;\n}\n',
          },
        };
        const file = files[source.path];
        return Promise.resolve(
          file
            ? { kind: 'texto', ...file, version: 'a'.repeat(64), readOnly: null }
            : { kind: 'no_editable', reason: 'No está.' },
        );
      },
      writeFile: (request: unknown) => {
        teacher.push({ writeFile: request });
        return Promise.resolve({ ok: true, version: 'b'.repeat(64) });
      },
      startAgent: (request: { taskId: string }) => {
        calls.push(request);
        const { taskId } = request;
        const say = (event: unknown) => events.forEach((l) => l({ taskId, event }));
        // Como los CLI de verdad: lo primero que cuentan es su sesión.
        say({ kind: 'sesion', sessionId: 'sesion-abc-123' });
        // En modo lento el primer turno no termina nunca: la app se cierra a mitad.
        if (localStorage.getItem('modo') === 'lento' && calls.length === 1) {
          return Promise.resolve();
        }
        setTimeout(() => {
          say({
            kind: 'herramienta',
            tool: 'Terminal',
            target: 'cat src/login.ts',
            detail: 'bien',
          });
          say({ kind: 'herramienta', tool: 'Editar', target: 'src/login.ts', detail: 'cambiado' });
          // Las pruebas: la primera vez fallan y la segunda pasan.
          const test = "/bin/zsh -lc 'npm test'";
          say({ kind: 'herramienta', tool: 'Terminal', target: test, detail: 'falló (1)' });
          say({ kind: 'herramienta', tool: 'Terminal', target: test, detail: 'bien' });
          say({ kind: 'mensaje', text: 'He arreglado el login con Enter.' });
          say({
            kind: 'uso',
            usage: { inputTokens: 12000, cachedTokens: 8000, outputTokens: 400, costUsd: null },
          });
        }, 200);
        setTimeout(() => {
          done.forEach((l) =>
            l({
              taskId,
              result: {
                ok: true,
                // En modo permiso, el primer turno se para a pedir «npm install zod»
                // (o la orden que diga la prueba).
                ...(localStorage.getItem('modo') === 'permiso' && calls.length === 1
                  ? {
                      sessionId: 'sesion-abc-123',
                      permission: {
                        tool: 'Bash',
                        command: localStorage.getItem('orden') ?? 'npm install zod',
                        reason: 'para las pruebas',
                      },
                    }
                  : {}),
                summary: 'He arreglado el login con Enter.',
                error: null,
                usage: { inputTokens: 12000, cachedTokens: 8000, outputTokens: 400, costUsd: null },
                files: [{ path: 'src/login.ts', added: 4, removed: 1 }],
              },
            }),
          );
        }, 600);
        return Promise.resolve();
      },
      stopAgent: () => Promise.resolve(),
      taskPatch: () => Promise.resolve('+ if (event.key === "Enter") entrar();'),
      confirmTask: (taskId: string, message: string) => {
        calls.push({ confirm: taskId, message });
        return Promise.resolve({ ok: true, error: null });
      },
      // El profesor real de mentira: a la primera ya tiene la ficha lista.
      getTeacherConfig: () =>
        Promise.resolve(
          localStorage.getItem('profe') === 'ninguno'
            ? null
            : { animal: 'buho', provider: 'claude', model: 'opus', effort: 'media' },
        ),
      setTeacherConfig: (config: unknown) => {
        teacher.push({ config });
        return Promise.resolve();
      },
      stopTeacher: () => Promise.resolve(),
      // El Oso ya es profesor de otro proyecto.
      teachersTaken: () => Promise.resolve(['oso']),
      teacherModels: () =>
        Promise.resolve({
          claude: [
            { value: 'opus', label: 'Opus (el último)' },
            { value: 'sonnet', label: 'Sonnet (el último)' },
          ],
          codex: [
            { value: 'gpt-6.2-sol', label: 'GPT-6.2-Sol' },
            { value: 'gpt-6.2-astra', label: 'GPT-6.2-Astra' },
          ],
        }),
      getTeacherMemory: () => Promise.resolve({ general: '', proyecto: '' }),
      setTeacherMemory: (memory: unknown) => {
        teacher.push({ memory });
        return Promise.resolve();
      },
      onTeacherActivity: () => () => undefined,
      // Claude al 86 % de sus 5 horas (aviso) y Codex sin dato de 5 horas, solo el semanal.
      getLimits: () =>
        Promise.resolve({
          claude: {
            fiveHour: { usedPercent: 86, resetsAt: Date.now() + 2 * 3600_000 },
            weekly: { usedPercent: 14, resetsAt: Date.now() + 3 * 86_400_000 },
            seenAt: Date.now() - 5 * 60_000,
          },
          codex: {
            fiveHour: null,
            weekly: { usedPercent: 16, resetsAt: Date.now() + 86_400_000 },
            seenAt: Date.now() - 2 * 3600_000,
          },
        }),
      onLimits: () => () => undefined,
      askTeacher: (request: { prompt: string; sessionId: string | null }) => {
        teacher.push(request);
        return new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                ok: true,
                error: null,
                sessionId: 'sesion-profe-1',
                model: 'claude-opus-5-5',
                usage: { inputTokens: 900, cachedTokens: 9000, outputTokens: 300, costUsd: 0.03 },
                answer: {
                  reply: 'He mirado `src/login.ts`. La ficha está **lista**.',
                  ready: true,
                  ficha: {
                    title: 'Arreglar el login',
                    description: 'Que el botón de entrar funcione con Enter en src/login.ts.',
                    doneWhen: 'Las pruebas del login pasan.',
                    zone: 'login',
                    files: null,
                    limits: '',
                    budget: 'medio',
                    providerId: 'codex',
                    assignedAgentId: null,
                    dependsOn: localStorage.getItem('espera')
                      ? [localStorage.getItem('espera')]
                      : null,
                    destination: localStorage.getItem('destino') ?? 'pizarra',
                    scheduledAt: null,
                  },
                },
              }),
            150,
          ),
        );
      },
      onAgentEvent: (listener: Listener) => {
        events.push(listener);
        return () => undefined;
      },
      onAgentDone: (listener: Listener) => {
        done.push(listener);
        return () => undefined;
      },
      onAgentAsk: () => () => undefined,
      answerAgent: () => Promise.resolve(),
      discardTask: () => Promise.resolve(),
    };
  });
}

/** Mapache pasa a real y el profesor le apunta una tarea de login. */
async function realTaskForPenguin(page: Page) {
  await page.goto('/');

  // Mapache (Codex, libre) pasa a ser real.
  await page.getByRole('button', { name: 'Pupitre 3: Mapache' }).click();
  await expect(page.getByTestId('modo-alumno')).toContainText('Listo para trabajar de verdad');
  await page.getByTestId('modo-alumno').getByRole('button', { name: 'Real' }).click();
  await expect(page.getByTestId('modo-alumno')).toContainText('Codex CLI 0.174.0 · gpt-6.2-sol');

  // El profesor apunta una tarea para Codex; Capibara está ocupada, así que la coge Mapache.
  await page.getByRole('button', { name: /Profesor Búho/ }).click();
  const input = page.getByLabel('Mensaje para el profesor');
  await expect(page.getByTestId('profesor-simulado')).toHaveCount(0);
  await input.fill('Quiero que el login funcione con Enter');
  await input.press('Enter');
  await expect(page.getByTestId('ficha')).toContainText('lista para apuntar');
  // ODD: tus palabras van literales al alumno, y la ficha te las enseña.
  await expect(page.getByTestId('ficha')).toContainText(
    'Tu petición, literalQuiero que el login funcione con Enter',
  );
  await expect(page.getByTestId('chat')).toContainText('claude-opus-5-5');
  await page.getByRole('button', { name: 'Apuntar en la pizarra' }).click();
  await expect(page.getByTestId('chat')).toContainText('Apuntada en la pizarra');
  const asked = await page.evaluate(
    () => (window as unknown as { __teacher: { prompt: string }[] }).__teacher,
  );
  expect(asked).toHaveLength(1);
  expect(asked[0]?.prompt).toContain('codex-2: Mapache, IA codex, real, libre');
}

test('un alumno real recibe la tarea, cuenta lo que hace y se aprueba con su diff', async ({
  page,
}) => {
  await mockBridge(page);
  await realTaskForPenguin(page);

  await page.getByRole('button', { name: 'Pupitre 3: Mapache' }).click();
  const transcript = page.getByTestId('transcripcion');
  await expect(transcript).toContainText('He arreglado el login con Enter.');
  await expect(transcript).toContainText('src/login.ts');

  const calls = await page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls);
  // El esfuerzo es el que se pidió en la tarea («normal»), no el del alumno (baja).
  expect(calls[0]).toMatchObject({ taskId: 'T6', providerId: 'codex', effort: 'media' });
  expect(JSON.stringify(calls[0])).toContain('No hagas commit');
  // ODD: el encargo cita literalmente lo que pediste, sin resumirlo.
  expect(JSON.stringify(calls[0])).toContain(
    'Lo que pidió la persona, literal:\\n> Quiero que el login funcione con Enter',
  );

  const review = page.getByTestId('revision-T6');
  await expect(review).toContainText('src/login.ts');
  await expect(review).toContainText('+4');
  await expect(review).toContainText('20 mil tokens de entrada');
  // Las pruebas que ejecutó de verdad, con el resultado de la última vez.
  await expect(review.getByTestId('pruebas-T6')).toHaveText(
    'Pruebas que ejecutó: ✓ npm test (2 veces, cuenta la última)',
  );
  // Entregada sin aprobar, su archivo sigue marcado como suyo en el proyecto.
  await page.getByRole('tab', { name: 'Proyecto' }).click();
  await expect(page.getByTestId('marca-src/login.ts')).toContainText('T6');
  await page.getByRole('tab', { name: /Revisar/ }).click();
  await review.getByRole('button', { name: 'Ver cambios' }).click();
  await expect(review).toContainText('entrar();');

  // El consumo total está en los ajustes de la escuela, separado en tarea, caché y coste.
  await page.getByTestId('abrir-ajustes-escuela').click();
  await expect(page.getByTestId('consumo').getByRole('row', { name: /Codex/ })).toContainText('1');
  await page.getByTestId('cerrar-vista').click();

  // Desde la pizarra, la ficha en revisión lleva a su revisión, aunque el panel esté en otra pestaña.
  await page.getByRole('tab', { name: 'Proyecto' }).click();
  await page.getByRole('button', { name: /^Pizarra/ }).click();
  await page.getByTestId('tarea-T6').click();
  await expect(page.getByRole('tab', { name: /Revisar/ })).toHaveAttribute('aria-selected', 'true');
  await expect(review).toBeVisible();

  await review.getByRole('button', { name: 'Aprobar y confirmar' }).click();
  await expect(review).toHaveCount(0);
  const after = await page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls);
  expect(after[1]).toEqual({ confirm: 'T6', message: 'T6: Arreglar el login' });
});

test('si la app se cierra a mitad, al volver se reanuda su misma sesión', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('modo', 'lento'));
  await mockBridge(page);
  await realTaskForPenguin(page);
  await page.getByRole('button', { name: 'Pupitre 3: Mapache' }).click();
  await expect(page.getByTestId('trabajando')).toBeVisible();

  // Se cierra la app (se recarga la ventana) con Mapache trabajando y su sesión ya guardada.
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem('aula') ?? ''))
    .toContain('sesion-abc-123');
  await page.reload();
  await page.getByRole('button', { name: /Profesor Búho/ }).click();
  const card = page.getByTestId('chat').getByTestId('aviso-T6');
  await expect(card).toContainText('se quedó a medias al cerrar la app');
  await expect(page.getByTestId('pupitres')).toContainText('Esperando');
  // No se relanza sola: tras reabrir no se ha lanzado ningún CLI.
  expect(
    await page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls.length),
  ).toBe(0);

  await card.getByRole('button', { name: 'Reanudar' }).click();
  await expect
    .poll(async () =>
      page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls.length),
    )
    .toBe(1);
  const calls = await page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls);
  expect(calls[0]).toMatchObject({
    taskId: 'T6',
    resume: { sessionId: 'sesion-abc-123', restart: true, permission: null },
  });
  await expect(page.getByTestId('chat').getByTestId('avisos-plegados')).toContainText('reanudada');
});

test('un alumno real se para a pedir permiso; al aprobar sigue su misma sesión', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('modo', 'permiso'));
  await mockBridge(page);
  await realTaskForPenguin(page);

  // La petición sale en el panel, en su sesión, en su ficha y como tarjeta en el chat del profesor.
  const panel = page.getByTestId('panel-permisos');
  await expect(panel).toContainText('npm install zod');
  const card = page.getByTestId('chat').getByTestId('aviso-T6');
  await expect(card).toContainText('pide permiso');
  await expect(card).toContainText('npm install zod');
  await page.getByRole('button', { name: 'Pupitre 3: Mapache' }).click();
  await expect(page.getByTestId('transcripcion')).toContainText('Pide permisoUsar Bash');
  await expect(page.getByTestId('pupitres')).toContainText('Esperando');
  // Desde la sesión del alumno, el profesor avisa de que tiene algo pendiente.
  await expect(page.getByTestId('avisos-profesor')).toHaveText('1');

  // Se responde desde la tarjeta del chat, con los mismos botones que en Revisar.
  await page.getByRole('button', { name: /Profesor Búho/ }).click();
  await expect(card.getByRole('button', { name: 'Otra instrucción' })).toBeVisible();
  await card.getByRole('button', { name: 'Aprobar' }).click();
  await expect
    .poll(async () =>
      page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls.length),
    )
    .toBe(2);
  const calls = await page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls);
  expect(calls[1]).toMatchObject({
    taskId: 'T6',
    resume: { sessionId: 'sesion-abc-123', permission: { command: 'npm install zod' } },
  });
  await expect(page.getByTestId('revision-T6')).toContainText('src/login.ts');

  // La tarjeta respondida se pliega en una línea y la entrega llega como otra tarjeta.
  const chat = page.getByTestId('chat');
  await expect(chat).not.toContainText('npm install zod');
  await expect(chat.getByTestId('avisos-plegados')).toContainText('permiso respondido');
  await expect(chat.getByTestId('aviso-T6')).toContainText('ha terminado: para revisar');

  // «Pedir cambios» la devuelve a Mapache, que sigue su misma sesión en su carpeta.
  const review = page.getByTestId('revision-T6');
  await review.getByRole('button', { name: 'Pedir cambios' }).click();
  await review.getByLabel('Cambios para Mapache').fill('Que también funcione con el botón');
  await review.getByRole('button', { name: 'Devolver a Mapache' }).click();
  await expect
    .poll(async () =>
      page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls.length),
    )
    .toBe(3);
  const again = await page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls);
  expect(again[2]).toMatchObject({
    taskId: 'T6',
    resume: {
      sessionId: 'sesion-abc-123',
      permission: null,
      feedback: 'Que también funcione con el botón',
    },
  });
  await expect(chat.getByTestId('avisos-plegados').first()).toBeVisible();
  // Vuelve a entregar: la tarjeta nueva se puede descartar desde Revisar (borra su carpeta).
  await expect(page.getByTestId('revision-T6')).toBeVisible();
  await page.getByTestId('revision-T6').getByRole('button', { name: 'Descartar' }).click();
  await expect(page.getByTestId('revision-T6')).toHaveCount(0);
  await expect(chat.getByTestId('aviso-T6')).toHaveCount(0);
});

test('en Smart, instalar lo que ya pide el proyecto se aprueba solo; en Proyecto se cambia el nivel', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('modo', 'permiso');
    localStorage.setItem('orden', 'npm ci');
  });
  await mockBridge(page);
  await realTaskForPenguin(page);

  // Sin preguntarte: sigue su sesión con «npm ci» aprobado.
  await expect
    .poll(async () =>
      page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls.length),
    )
    .toBe(2);
  await expect(page.getByTestId('panel-permisos')).toHaveCount(0);

  await page.getByRole('tab', { name: 'Proyecto' }).click();
  const settings = page.getByTestId('ajustes-permisos');
  await expect(settings.getByRole('radio', { name: 'Smart' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await settings.getByRole('radio', { name: 'Estricto' }).click();
  await expect(settings).toContainText('Te pregunta todo lo que tenga riesgo');
  await page.getByRole('tab', { name: 'Historial' }).click();
  await expect(page.getByLabel('Registro de acciones')).toContainText('Se aprueba solo');
});

test('el director contrata al profesor y lo ajusta desde la rueda de su recuadro', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('profe', 'ninguno'));
  await mockBridge(page);
  await page.goto('/');

  // Sin profesor no sale ninguno: un cartel de «Se busca profesor» con su botón.
  const wanted = page.getByTestId('se-busca-profesor');
  await expect(wanted).toContainText('Se busca profesor');
  await expect(page.getByRole('navigation').getByText('Profesor Búho')).toHaveCount(0);
  await wanted.getByRole('button', { name: 'Contratar profesor' }).click();
  const hire = page.getByTestId('ajustes-profesor');
  await expect(hire).toContainText('Eres el director de la escuela');
  // Los animales de los alumnos no se pueden contratar.
  await expect(hire.getByRole('button', { name: /Zorro/ })).toHaveCount(0);
  await hire.getByRole('button', { name: /León/ }).click();
  await hire.getByLabel('IA del profesor').selectOption('codex');
  // El modelo se elige de la lista de su IA; no se escribe.
  const model = hire.getByLabel('Modelo del profesor');
  await expect(model).toHaveJSProperty('tagName', 'SELECT');
  await expect(model).toHaveValue('gpt-6.2-sol');
  await model.selectOption('gpt-6.2-astra');
  await hire.getByLabel('Esfuerzo del profesor').selectOption('alta');
  await hire.getByRole('button', { name: 'Contratar al Profesor León' }).click();

  const chat = page.getByTestId('chat');
  await expect(chat).toContainText('Soy el Profesor León');
  await expect(page.getByRole('button', { name: /Profesor León/ })).toBeVisible();
  // Nada de ajustes encima del chat: van en la rueda del recuadro del profesor.
  await expect(page.getByTestId('agente-profesor')).toHaveCount(0);

  await page.getByRole('button', { name: 'Ajustes del profesor' }).click();
  const settings = page.getByTestId('ajustes-profesor');
  // En los ajustes del profesor no hay panel del proyecto.
  await expect(page.getByRole('tablist', { name: 'Panel del proyecto' })).toHaveCount(0);
  // El Oso es profesor de otro proyecto: no se ofrece.
  await expect(settings.getByRole('button', { name: /Oso/ })).toHaveCount(0);
  await settings.getByLabel('IA del profesor').selectOption('claude');
  await expect(settings.getByTestId('aviso-ia')).toContainText(
    'la conversación en curso empieza de nuevo',
  );
  // Si no le gusta el león, lo cambia por otro libre: chat nuevo, un solo saludo.
  await settings.getByRole('button', { name: /Erizo/ }).click();
  await expect(settings.getByTestId('aviso-profesor')).toContainText(
    'La memoria del proyecto se queda',
  );
  await settings.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(chat).toContainText('Soy el Profesor Erizo');
  await expect(chat).not.toContainText('Profesor León');
  await expect(chat.locator('li')).toHaveCount(1);
  await expect(page.getByRole('button', { name: /Profesor Erizo/ })).toBeVisible();

  // Cambiar solo de animal, sin tocar la IA, también se puede guardar.
  await page.getByRole('button', { name: 'Ajustes del profesor' }).click();
  await settings.getByRole('button', { name: /León/ }).click();
  await expect(settings.getByTestId('aviso-profesor')).toBeVisible();
  await settings.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(chat).toContainText('Soy el Profesor León');
  await expect(page.getByRole('button', { name: /Profesor León/ })).toBeVisible();

  // La memoria se ordena en los mismos ajustes.
  await page.getByRole('button', { name: 'Ajustes del profesor' }).click();
  await page.getByLabel('Cómo trabajas (todos los proyectos)').fill('- Sin emojis');
  await page.getByRole('button', { name: 'Guardar memoria' }).click();
  await expect(page.getByTestId('memoria-profesor')).toContainText('Guardada');

  const sent = await page.evaluate(
    () => (window as unknown as { __teacher: { config?: unknown; memory?: unknown }[] }).__teacher,
  );
  expect(sent[0]?.config).toEqual({
    animal: 'leon',
    provider: 'codex',
    model: 'gpt-6.2-astra',
    effort: 'alta',
  });
  expect(sent[1]?.config).toMatchObject({ animal: 'erizo', provider: 'claude', model: 'opus' });
  expect(sent[2]?.config).toMatchObject({ animal: 'leon', provider: 'claude', model: 'opus' });
  expect(sent[3]?.memory).toEqual({ general: '- Sin emojis', proyecto: '' });
});

test('la ficha puede ir al baúl de ideas en vez de a la pizarra', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('destino', 'baul'));
  await mockBridge(page);
  await page.goto('/');
  const input = page.getByLabel('Mensaje para el profesor');
  await input.fill('Una idea para más adelante: login con Enter');
  await input.press('Enter');
  await expect(page.getByTestId('ficha')).toContainText('baúl de ideas');
  await page.getByRole('button', { name: 'Guardar en el baúl de ideas' }).click();
  await expect(page.getByTestId('chat')).toContainText('Guardada en el baúl de ideas como T6');
  await page.getByRole('button', { name: /Baúl de ideas/ }).click();
  await expect(page.getByText('Arreglar el login')).toBeVisible();
});

test('una ficha que espera a otra tarea va a Programadas hasta que esa termine', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('destino', 'programada');
    localStorage.setItem('espera', 'T1');
  });
  await mockBridge(page);
  await page.goto('/');
  const input = page.getByLabel('Mensaje para el profesor');
  await input.fill('Cuando acabe T1, arregla el login con Enter');
  await input.press('Enter');
  await expect(page.getByTestId('ficha')).toContainText('cuando termine T1');
  await page.getByRole('button', { name: 'Programar cuando termine T1' }).click();
  await expect(page.getByTestId('chat')).toContainText(
    'Programada como T6: «Arreglar el login». Pasará a la pizarra cuando termine T1.',
  );
  await page.getByRole('button', { name: /Programadas/ }).click();
  await expect(page.getByTestId('cuando-T6')).toHaveText('Se activará cuando termine T1');
});

test('el profesor no se traslada de proyecto con tareas en marcha o por revisar', async ({
  page,
}) => {
  await mockBridge(page);
  await page.goto('/');

  // El proyecto va dentro del recuadro del profesor, con su botón y su aviso al pasar el ratón.
  const project = page.getByRole('navigation').getByTestId('repositorio');
  await expect(project).toContainText('proyecto');
  const move = project.getByRole('button', { name: 'Trasladar al profesor' });
  await expect(move).toHaveAttribute('title', 'Cambiar de proyecto');

  // En la clase de ejemplo hay tareas en marcha: no se va y dice por qué.
  await move.click();
  await expect(project.getByRole('status')).toContainText('Todavía no puedo trasladarme');
  await expect(project.getByRole('status')).toContainText('está en marcha');
  const asked = await page.evaluate(
    () => (window as unknown as { __teacher: unknown[] }).__teacher,
  );
  expect(asked).not.toContainEqual({ chooseRepo: true });
});

test('un archivo de Proyecto se abre en el centro, se edita, enseña sus cambios y se divide', async ({
  page,
}) => {
  // CodeMirror tiene que funcionar con la CSP estricta de la app, sin estilos en línea bloqueados.
  const problems: string[] = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(e.message));
  await mockBridge(page);
  await page.goto('/');
  const chat = page.getByTestId('chat');
  await expect(chat).toBeVisible();

  // Un archivo sin cambios: sustituye al profesor en el centro y se edita allí mismo.
  await page.getByRole('tab', { name: 'Proyecto' }).click();
  await page.getByRole('button', { name: 'README.md' }).click();
  const view = page.getByTestId('vista-archivo');
  await expect(view).toBeVisible();
  await expect(chat).toBeHidden();
  const editor = view.getByLabel('Contenido de README.md');
  await expect(editor).toContainText('# Proyecto');
  await expect(view.getByRole('button', { name: 'Cambios' })).toHaveCount(0);
  await editor.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('Hola desde Chalkteacher');
  await expect(view).toContainText('sin guardar');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(view.getByTestId('aviso-archivo')).toContainText('Guardado');
  await expect(view).not.toContainText('sin guardar');
  const sent = await page.evaluate(
    () => (window as unknown as { __teacher: { writeFile?: unknown }[] }).__teacher,
  );
  expect(sent.find((s) => s.writeFile)?.writeFile).toEqual({
    path: 'README.md',
    taskId: null,
    content: '# Proyecto\nHola desde Chalkteacher',
    version: 'a'.repeat(64),
  });

  // Un archivo con cambios se abre enseñando el diff, y se puede pasar a editar.
  await page.getByRole('button', { name: 'src/login.ts' }).click();
  await expect(view.getByRole('button', { name: 'Cambios' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(view).toContainText('con cambios');
  await expect(view.locator('.cm-deletedChunk')).toContainText('return false;');
  await expect(view.locator('.cm-changedLine')).toContainText('return true;');
  // Rojo lo quitado y verde lo añadido, que se vean de verdad (no casi transparentes).
  const alpha = (selector: string) =>
    view
      .locator(selector)
      .first()
      .evaluate((el) => {
        const match = /rgba?\(([^)]+)\)/.exec(getComputedStyle(el).backgroundColor);
        const parts = match?.[1]?.split(/[ ,/]+/).filter(Boolean) ?? [];
        return parts.length > 3 ? Number(parts[3]) : 1;
      });
  expect(await alpha('.cm-changedLine')).toBeGreaterThanOrEqual(0.12);
  expect(await alpha('.cm-deletedChunk')).toBeGreaterThanOrEqual(0.12);
  await view.getByRole('button', { name: 'Editar' }).click();
  await expect(view.locator('.cm-deletedChunk')).toHaveCount(0);

  // Al elegir un alumno en la barra, el archivo se aparta y vuelve con su botón.
  await page.getByRole('button', { name: 'Pupitre 3: Mapache' }).click();
  await expect(view).toBeHidden();
  await page.getByRole('button', { name: 'login.ts' }).click();
  await expect(view).toBeVisible();

  // Dividido: el alumno a un lado y el archivo al otro.
  await view.getByRole('button', { name: 'Dividir en dos columnas' }).click();
  await expect(page.getByTestId('transcripcion')).toBeVisible();
  await expect(view).toBeVisible();
  await page.getByRole('button', { name: /Profesor Búho/ }).click();
  await expect(chat).toBeVisible();
  await expect(view).toBeVisible();

  // Cerrar con cambios sin guardar pregunta antes.
  await view.getByLabel('Contenido de src/login.ts').click();
  await page.keyboard.type('// nota ');
  await view.getByRole('button', { name: 'Cerrar el archivo' }).click();
  await expect(view.getByTestId('cerrar-sin-guardar')).toBeVisible();
  await view.getByRole('button', { name: 'Descartar' }).click();
  await expect(view).toHaveCount(0);
  await expect(chat).toBeVisible();
  expect(problems).toEqual([]);
});

test('los límites de 5 horas se ven abajo y el semanal al pulsar; el detalle, en Ajustes', async ({
  page,
}) => {
  await mockBridge(page);
  await page.goto('/');

  const claude = page.getByTestId('limite-claude');
  await expect(claude).toContainText('86 %');
  await expect(claude).toHaveAttribute('data-level', 'aviso');
  await expect(page.getByTestId('limite-codex')).toContainText('sin dato');

  await claude.click();
  const week = page.getByTestId('semana-claude');
  await expect(week).toContainText('Semana');
  await expect(week).toContainText('14 %');
  await expect(week).toContainText('Dato de hace 5 min');
  await page.keyboard.press('Escape');
  await expect(week).toHaveCount(0);

  await page.getByTestId('abrir-ajustes-escuela').click();
  await expect(page.getByTestId('ajustes-limite-codex')).toContainText('16 %');
  await expect(page.getByTestId('ajustes-limite-codex')).toContainText('sin dato');
  await expect(page.getByTestId('consumo')).toContainText('Claude');
  // Las versiones de los CLI, aquí y no en la barra de abajo.
  await expect(page.getByTestId('versiones-cli')).toContainText('0.174.0');
  await expect(page.getByTestId('barra-estado')).not.toContainText('0.174.0');
});

test('la primera vez eliges tu editor entre los instalados, y se queda en Ajustes de la escuela', async ({
  page,
}) => {
  await mockBridge(page);
  await page.goto('/');
  await page.getByRole('tab', { name: 'Proyecto' }).click();
  await page.getByRole('button', { name: 'README.md' }).click();
  const view = page.getByTestId('vista-archivo');
  await view.getByRole('button', { name: 'Abrir en tu editor de código' }).click();

  // Pregunta con cuál, sin haber abierto nada todavía.
  const picker = page.getByTestId('elegir-editor');
  await expect(picker).toBeVisible();
  await expect(picker.getByRole('radio')).toHaveCount(3);
  await picker.getByLabel('Visual Studio Code').check();
  await picker.getByRole('button', { name: 'Abrir con Visual Studio Code' }).click();
  await expect(picker).toBeHidden();
  const opened = () =>
    page.evaluate(() =>
      (
        window as unknown as { __teacher: { openFile?: string; editor?: string | null }[] }
      ).__teacher.filter((t) => t.openFile),
    );
  await expect.poll(async () => (await opened()).at(-1)?.editor).toBe('Visual Studio Code');

  // La segunda vez ya no pregunta.
  await view.getByRole('button', { name: 'Abrir en tu editor de código' }).click();
  await expect.poll(async () => (await opened()).length).toBe(3);
  await expect(picker).toHaveCount(0);

  // Y se cambia en Ajustes de la escuela.
  await page.getByTestId('abrir-ajustes-escuela').click();
  const select = page.getByTestId('ajustes-editor');
  await expect(select).toHaveValue('Visual Studio Code');
  await select.selectOption('Zed');
  await expect(select).toHaveValue('Zed');
  expect(await page.evaluate(() => localStorage.getItem('editor'))).toBe('Zed');
});
