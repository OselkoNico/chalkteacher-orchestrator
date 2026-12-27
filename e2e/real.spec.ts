import { expect, test, type Page } from '@playwright/test';
import { mockBridge } from './fixtures/bridge';

/**
 * El camino de un alumno en la interfaz, con un puente de escritorio de
 * mentira (e2e/fixtures/bridge.ts): el proceso principal (CLI, git) tiene sus
 * propias pruebas.
 */
/** El profesor apunta una tarea de login para Codex: la coge Capibara, la primera libre. */
async function loginTask(page: Page, level = 'medio · gpt-6.2-sol · esfuerzo medio') {
  await page.goto('/');
  const input = page.getByLabel('Mensaje para el profesor');
  await expect(page.getByTestId('sin-profesor')).toHaveCount(0);
  await input.fill('Quiero que el login funcione con Enter');
  await input.press('Enter');
  await expect(page.getByTestId('ficha')).toContainText('lista para apuntar');
  // ODD: tus palabras van literales al alumno, y la ficha te las enseña.
  await expect(page.getByTestId('ficha')).toContainText(
    'Tu petición, literalQuiero que el login funcione con Enter',
  );
  await expect(page.getByTestId('ficha')).toContainText(`Nivel${level}`);
  await expect(page.getByTestId('chat')).toContainText('claude-opus-5-5');
  await page.getByRole('button', { name: 'Apuntar en la pizarra' }).click();
  await expect(page.getByTestId('chat')).toContainText('Apuntada en la pizarra');
  const asked = await page.evaluate(
    () => (window as unknown as { __teacher: { prompt: string }[] }).__teacher,
  );
  expect(asked).toHaveLength(1);
  expect(asked[0]?.prompt).toContain('codex-1: Capibara, IA codex, libre');
}

test('un alumno real recibe la tarea, cuenta lo que hace y se aprueba con su diff', async ({
  page,
}) => {
  await mockBridge(page);
  await loginTask(page);

  await page.getByRole('button', { name: 'Pupitre 2: Capibara' }).click();
  const transcript = page.getByTestId('transcripcion');
  await expect(transcript).toContainText('He arreglado el login con Enter.');
  await expect(transcript).toContainText('src/login.ts');

  const calls = await page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls);
  // Nivel medio con la tabla de serie: el modelo de tu CLI y esfuerzo medio.
  expect(calls[0]).toMatchObject({
    taskId: 'T1',
    providerId: 'codex',
    effort: 'media',
    model: null,
  });
  expect(JSON.stringify(calls[0])).toContain('No hagas commit');
  // ODD: el encargo cita literalmente lo que pediste, sin resumirlo.
  expect(JSON.stringify(calls[0])).toContain(
    'Lo que pidió la persona, literal:\\n> Quiero que el login funcione con Enter',
  );

  const review = page.getByTestId('revision-T1');
  await expect(review).toContainText('src/login.ts');
  await expect(review).toContainText('+4');
  await expect(review).toContainText('20 mil tokens de entrada');
  // Las pruebas que ejecutó de verdad, con el resultado de la última vez.
  await expect(review.getByTestId('pruebas-T1')).toHaveText(
    'Pruebas que ejecutó: ✓ npm test (2 veces, cuenta la última)',
  );
  // Entregada sin aprobar, su archivo sigue marcado como suyo en el proyecto.
  await page.getByRole('tab', { name: 'Proyecto' }).click();
  await expect(page.getByTestId('marca-src/login.ts')).toContainText('T1');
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
  await page.getByTestId('tarea-T1').click();
  await expect(page.getByRole('tab', { name: /Revisar/ })).toHaveAttribute('aria-selected', 'true');
  await expect(review).toBeVisible();

  await review.getByRole('button', { name: 'Aprobar y confirmar' }).click();
  await expect(review).toHaveCount(0);
  const after = await page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls);
  expect(after[1]).toEqual({ confirm: 'T1', message: 'T1: Arreglar el login' });
});

test('si la app se cierra a mitad, al volver se reanuda su misma sesión', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('modo', 'lento'));
  await mockBridge(page);
  await loginTask(page);
  await page.getByRole('button', { name: 'Pupitre 2: Capibara' }).click();
  await expect(page.getByTestId('trabajando')).toBeVisible();

  // Se cierra la app (se recarga la ventana) con Capibara trabajando y su sesión ya guardada.
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem('aula') ?? ''))
    .toContain('sesion-abc-123');
  await page.reload();
  await page.getByRole('button', { name: /Profesor Búho/ }).click();
  const card = page.getByTestId('chat').getByTestId('aviso-T1');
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
    taskId: 'T1',
    resume: { sessionId: 'sesion-abc-123', restart: true, permission: null },
  });
  await expect(page.getByTestId('chat').getByTestId('avisos-plegados')).toContainText('reanudada');
});

test('un alumno real se para a pedir permiso; al aprobar sigue su misma sesión', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('modo', 'permiso'));
  await mockBridge(page);
  await loginTask(page);

  // La petición sale entera en el panel y en su sesión; en el chat del profesor, en una línea.
  const panel = page.getByTestId('panel-permisos');
  await expect(panel).toContainText('npm install zod');
  await expect(page.getByTestId('pupitres').locator('[data-phase=permiso]')).toBeVisible();
  const card = page.getByTestId('chat').getByTestId('aviso-T1');
  await expect(card).toContainText('pide permiso');
  await expect(card).not.toContainText('npm install zod');
  await expect(card.getByRole('button', { name: 'Aprobar' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Pupitre 2: Capibara' }).click();
  await expect(page.getByTestId('transcripcion')).toContainText('Pide permisoUsar Bash');
  await expect(page.getByTestId('pupitres')).toContainText('Esperando');
  // Desde la sesión del alumno, el profesor avisa de que tiene algo pendiente.
  await expect(page.getByTestId('avisos-profesor')).toHaveText('1');

  // La línea del chat lleva al permiso en Revisar, aunque el panel esté escondido o en otra pestaña.
  await page.getByRole('button', { name: /Profesor Búho/ }).click();
  await page.getByRole('tab', { name: 'Proyecto' }).click();
  await page.getByRole('button', { name: 'Ocultar proyecto' }).click();
  await expect(panel).toBeHidden();
  await card.getByRole('button', { name: 'Responder →' }).click();
  await expect(panel.locator('[data-permiso=T1]')).toBeFocused();
  await expect(panel.getByRole('button', { name: 'Otra instrucción' })).toBeVisible();
  await panel.getByRole('button', { name: 'Aprobar' }).click();
  await expect
    .poll(async () =>
      page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls.length),
    )
    .toBe(2);
  const calls = await page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls);
  expect(calls[1]).toMatchObject({
    taskId: 'T1',
    resume: { sessionId: 'sesion-abc-123', permission: { command: 'npm install zod' } },
  });
  await expect(page.getByTestId('revision-T1')).toContainText('src/login.ts');

  // La tarjeta respondida se pliega en una línea y la entrega llega como otra tarjeta.
  const chat = page.getByTestId('chat');
  await expect(chat).not.toContainText('npm install zod');
  await expect(chat.getByTestId('avisos-plegados')).toContainText('permiso respondido');
  await expect(chat.getByTestId('aviso-T1')).toContainText('ha terminado: para revisar');

  // «Pedir cambios» la devuelve a Capibara, que sigue su misma sesión en su carpeta.
  const review = page.getByTestId('revision-T1');
  await review.getByRole('button', { name: 'Pedir cambios' }).click();
  await review.getByLabel('Cambios para Capibara').fill('Que también funcione con el botón');
  await review.getByRole('button', { name: 'Devolver a Capibara' }).click();
  await expect
    .poll(async () =>
      page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls.length),
    )
    .toBe(3);
  const again = await page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls);
  expect(again[2]).toMatchObject({
    taskId: 'T1',
    resume: {
      sessionId: 'sesion-abc-123',
      permission: null,
      feedback: 'Que también funcione con el botón',
    },
  });
  await expect(chat.getByTestId('avisos-plegados').first()).toBeVisible();
  // Vuelve a entregar: la tarjeta nueva se puede descartar desde Revisar (conserva su carpeta).
  await expect(page.getByTestId('revision-T1')).toBeVisible();
  await page.getByTestId('revision-T1').getByRole('button', { name: 'Descartar' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(review).toBeVisible();
  await review.getByRole('button', { name: 'Descartar' }).click();
  await dialog.getByRole('button', { name: 'Papelera' }).click();
  await expect(page.getByTestId('revision-T1')).toHaveCount(0);
  await expect(chat.getByTestId('aviso-T1')).toHaveCount(0);
  await page.getByText('Papelera · 1').click();
  await page.getByRole('button', { name: /T1.*Deshacer descarte/ }).click();
  await dialog.getByRole('button', { name: 'Deshacer descarte' }).click();
  await expect(review).toBeVisible();
});

test('en Smart, instalar lo que ya pide el proyecto se aprueba solo; en Proyecto se cambia el nivel', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('modo', 'permiso');
    localStorage.setItem('orden', 'npm ci');
  });
  await mockBridge(page);
  await loginTask(page);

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

test('lo pequeño lo hace el propio profesor, sin pupitre, y su entrega pasa por Revisar', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('yo', 'si'));
  await mockBridge(page);
  await page.goto('/');
  const input = page.getByLabel('Mensaje para el profesor');
  await input.fill('Que el login funcione con Enter');
  await input.press('Enter');
  const chat = page.getByTestId('chat');
  // No hay ficha que confirmar: se pone él mismo.
  await expect(chat).toContainText('Esta la hago yo como T1');
  await expect(page.getByTestId('ficha')).toHaveCount(0);

  const calls = await page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls);
  // Con su IA, su modelo y su esfuerzo; las mismas reglas que un alumno.
  expect(calls[0]).toMatchObject({
    taskId: 'T1',
    providerId: 'claude',
    model: 'opus',
    effort: 'media',
  });
  expect(JSON.stringify(calls[0])).toContain('No hagas commit');

  const review = page.getByTestId('revision-T1');
  await expect(review).toContainText('Profesor Búho');
  await expect(review).toContainText('src/login.ts');
  await review.getByRole('button', { name: 'Aprobar y confirmar' }).click();
  await expect(review).toHaveCount(0);
});

test('mientras el profesor hace su tarea, su recuadro dice que trabaja y se ve en vivo junto a su chat', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('yo', 'si');
    localStorage.setItem('modo', 'lento');
  });
  await mockBridge(page);
  await page.goto('/');
  // Sin tareas suyas no hay nada que ver: solo su chat.
  await expect(page.getByTestId('trabajo-profesor')).toHaveCount(0);
  const input = page.getByLabel('Mensaje para el profesor');
  await input.fill('Que el login funcione con Enter');
  await input.press('Enter');
  await expect(page.getByTestId('chat')).toContainText('Esta la hago yo como T1');

  // Su recuadro, como el de un alumno: punto, «Trabajando» y en qué anda.
  await expect(page.getByTestId('estado-profesor')).toHaveText('Trabajando · explorando · T1');
  await expect(page.getByTestId('punto-profesor')).toHaveAttribute('data-status', 'trabajando');

  // Lo que escribes en el chat sigue ahí al ir y volver de su trabajo.
  await input.fill('Un borrador');
  await page.getByTestId('trabajo-profesor').click();
  const transcript = page.getByTestId('transcripcion');
  await expect(transcript).toContainText('T1 · Arreglar el login');
  await expect(page.getByTestId('trabajando')).toContainText('Trabajando en T1');
  await expect(page.getByTestId('chat')).toBeHidden();
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await expect(input).toHaveValue('Un borrador');
  await expect(transcript).toHaveCount(0);
});

test('en su trabajo se ve lo que hace su CLI y su permiso; al acabar su recuadro vuelve a lo de siempre', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('yo', 'si');
    localStorage.setItem('modo', 'permiso');
  });
  await mockBridge(page);
  await page.goto('/');
  const input = page.getByLabel('Mensaje para el profesor');
  await input.fill('Que el login funcione con Enter');
  await input.press('Enter');

  await expect(page.getByTestId('estado-profesor')).toHaveText(/^Esperando/);
  await expect(page.getByTestId('punto-profesor')).toHaveAttribute('data-status', 'esperando');
  await page.getByTestId('trabajo-profesor').click();
  const transcript = page.getByTestId('transcripcion');
  await expect(transcript).toContainText('src/login.ts');
  await expect(transcript).toContainText('He arreglado el login con Enter.');
  await expect(transcript).toContainText('Pide permisoUsar Bash');
  await transcript.getByRole('button', { name: 'Aprobar' }).click();

  await expect(page.getByTestId('revision-T1')).toContainText('src/login.ts');
  await expect(page.getByTestId('estado-profesor')).toHaveCount(0);
  await expect(page.getByTestId('punto-profesor')).toHaveCount(0);
  await expect(page.getByTestId('resumen-profesor')).toContainText('0 trabajando');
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
  await expect(page.getByTestId('chat')).toContainText('Guardada en el baúl de ideas como T1');
  await page.getByRole('button', { name: /Baúl de ideas/ }).click();
  await expect(page.getByText('Arreglar el login')).toBeVisible();
});

test('una ficha que espera a otra tarea va a Programadas hasta que esa termine', async ({
  page,
}) => {
  // T1 se queda trabajando; la segunda ficha espera a que termine.
  await page.addInitScript(() => localStorage.setItem('modo', 'lento'));
  await mockBridge(page);
  await loginTask(page);
  await page.evaluate(() => {
    localStorage.setItem('destino', 'programada');
    localStorage.setItem('espera', 'T1');
  });
  const input = page.getByLabel('Mensaje para el profesor');
  await input.fill('Cuando acabe T1, arregla el login con Enter');
  await input.press('Enter');
  await expect(page.getByTestId('ficha')).toContainText('cuando termine T1');
  await page.getByRole('button', { name: 'Programar cuando termine T1' }).click();
  await expect(page.getByTestId('chat')).toContainText(
    'Programada como T2: «Arreglar el login». Pasará a la pizarra cuando termine T1.',
  );
  await page.getByRole('button', { name: /Programadas/ }).click();
  await expect(page.getByTestId('cuando-T2')).toHaveText('Se activará cuando termine T1');
});

test('el profesor no se traslada de proyecto con tareas en marcha o por revisar', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('modo', 'lento'));
  await mockBridge(page);
  await loginTask(page);

  // El proyecto va dentro del recuadro del profesor, con su botón y su aviso al pasar el ratón.
  const project = page.getByRole('navigation').getByTestId('repositorio');
  await expect(project).toContainText('proyecto');
  const move = project.getByRole('button', { name: 'Trasladar al profesor' });
  await expect(move).toHaveAttribute('title', 'Cambiar de proyecto');

  // Con T1 en marcha no se va, y dice por qué.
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
  await page.getByRole('button', { name: 'Pupitre 2: Capibara' }).click();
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

  await page.setViewportSize({ width: 960, height: 600 });
  await expect(page.getByLabel('Mensaje para el profesor')).toBeInViewport();
  await expect(view.getByLabel('Contenido de src/login.ts')).toBeInViewport();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(960);
  await page.setViewportSize({ width: 1440, height: 900 });
  // Cerrar con cambios sin guardar pregunta antes.
  await view.getByLabel('Contenido de src/login.ts').click();
  await page.keyboard.type('// nota ');
  await expect(page.locator('.fileTabs [aria-pressed=true]')).toContainText('●');
  await view.getByRole('button', { name: 'Cerrar el archivo' }).click();
  await expect(view.getByTestId('cerrar-sin-guardar')).toBeVisible();
  await view.getByRole('button', { name: 'Descartar' }).click();
  await expect(view).toHaveCount(1);
  await expect(view).toContainText('README.md');
  await expect(view).not.toContainText('login.ts');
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

test('la tabla de niveles de Ajustes decide el modelo y el esfuerzo de cada tarea', async ({
  page,
}) => {
  await mockBridge(page);
  await page.goto('/');
  await page.getByTestId('abrir-ajustes-escuela').click();
  const levels = page.getByTestId('niveles-codex');
  await expect(levels).toContainText('Medio');

  // El desplegable ofrece todos los modelos de la IA, no solo el de tu CLI.
  const high = page.getByTestId('nivel-codex-alto-modelo');
  await expect(high.locator('option')).toHaveText([
    'el de tu CLI (gpt-6.2-sol)',
    'GPT-6.2-Sol · gpt-6.2-sol',
    'GPT-6.2-Astra · gpt-6.2-astra',
    'Otro… (escribir el nombre)',
  ]);
  await high.selectOption('gpt-6.2-astra');
  await expect(page.getByTestId('nivel-codex-alto-modelo')).toHaveValue('gpt-6.2-astra');

  // «Otro…» deja escribir un nombre que no está en la lista; con espacios no se guarda.
  await page.getByTestId('nivel-codex-medio-modelo').selectOption('__otro__');
  const model = page.getByTestId('nivel-codex-medio-modelo');
  await model.fill('gpt 6');
  await model.press('Enter');
  await expect(levels).toContainText('Sin espacios ni comillas');

  await model.fill('gpt-6.2-mini');
  await model.press('Enter');
  await expect(levels).not.toContainText('Sin espacios ni comillas');
  await page.getByTestId('nivel-codex-medio-esfuerzo').selectOption('alta');
  await page.getByTestId('cerrar-vista').click();

  // La ficha enseña lo que tocará antes de apuntarla, y el alumno se lanza con ello.
  await loginTask(page, 'medio · gpt-6.2-mini · esfuerzo alto');
  await page.getByRole('button', { name: 'Pupitre 2: Capibara' }).click();
  await expect(page.getByTestId('transcripcion')).toContainText('He arreglado el login con Enter.');
  const calls = await page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls);
  expect(calls[0]).toMatchObject({ taskId: 'T1', model: 'gpt-6.2-mini', effort: 'alta' });

  // Y se queda guardada para la próxima vez.
  await page.getByTestId('abrir-ajustes-escuela').click();
  await expect(page.getByTestId('nivel-codex-medio-modelo')).toHaveValue('gpt-6.2-mini');
  await expect(page.getByTestId('nivel-codex-alto-modelo')).toHaveValue('gpt-6.2-astra');

  // «Lista» vuelve al desplegable y deja el modelo de tu CLI.
  await page.getByTestId('nivel-codex-medio-lista').click();
  await expect(page.getByTestId('nivel-codex-medio-modelo')).toHaveValue('');
});

test('el idioma se cambia a inglés en Ajustes de la escuela y se recuerda', async ({ page }) => {
  await mockBridge(page);
  await page.goto('/');
  await expect(page.getByTestId('barra-estado')).toContainText('Clase en marcha');
  await page.getByTestId('abrir-ajustes-escuela').click();

  // Cambiar el idioma recarga la ventana con todos los textos en inglés.
  await page.getByTestId('idioma').selectOption('en');
  await expect(page.getByTestId('barra-estado')).toContainText('Class running');
  await expect(page.getByTestId('abrir-ajustes-escuela')).toHaveText('⚙ Settings');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  // Al recargar vuelve al chat, y el saludo automático del profesor sale en el idioma nuevo.
  await expect(page.getByText('Hi, Osel!')).toBeVisible();
  // Los animales también se traducen: el profesor y los alumnos se llaman en inglés.
  await expect(page.getByTestId('pupitres')).toContainText('Capybara');
  await expect(page.getByRole('heading', { name: 'Teacher Owl' })).toBeVisible();

  // Y sigue en inglés al volver a abrir la app.
  await page.reload();
  await expect(page.getByTestId('barra-estado')).toContainText('Class running');
});

test('una conversación nueva deja la anterior en el historial, en solo lectura', async ({
  page,
}) => {
  await mockBridge(page);
  await page.goto('/');
  const input = page.getByLabel('Mensaje para el profesor');
  await input.fill('¿Cómo va?');
  await input.press('Enter');
  await expect(page.getByTestId('chat')).toContainText('¿Cómo va?');
  await page.getByRole('button', { name: 'Nueva conversación' }).click();
  await expect(page.getByTestId('chat')).not.toContainText('¿Cómo va?');

  await page.getByRole('button', { name: 'Conversaciones anteriores' }).click();
  await page
    .getByTestId('historial')
    .getByRole('button', { name: /¿Cómo va\?/ })
    .click();
  await expect(page.getByTestId('chat')).toContainText('¿Cómo va?');
  await expect(page.getByLabel('Mensaje para el profesor')).toHaveCount(0);

  await page.getByRole('button', { name: 'Volver a la conversación actual' }).click();
  await expect(page.getByLabel('Mensaje para el profesor')).toBeVisible();
});

test('las otras aulas salen en la barra lateral, y jubilar pide confirmación', async ({ page }) => {
  await mockBridge(page);
  await page.goto('/');
  const others = page.getByTestId('otras-aulas');
  await expect(others).toContainText('Profesor Oso');
  await expect(others).toContainText('web · De vacaciones');
  await others.getByRole('button', { name: /Profesor Oso/ }).click();
  const asked = () =>
    page.evaluate(() => (window as unknown as { __teacher: unknown[] }).__teacher);
  await expect.poll(asked).toContainEqual({ openClassroom: '/Users/osel/web' });

  // Sin confirmar en el diálogo del sistema, el profesor sigue.
  await page.getByRole('button', { name: 'Ajustes del profesor' }).click();
  await page.getByRole('button', { name: 'Poner el aula de vacaciones' }).click();
  await expect.poll(asked).toContainEqual({ vacation: true });
  await page.getByRole('button', { name: 'Jubilar al profesor…' }).click();
  await expect.poll(asked).toContainEqual({ retire: true });
  await expect(page.getByTestId('se-busca-profesor')).toHaveCount(0);
});

test('«+ Otro profesor»: primero lo contratas y después eliges su proyecto', async ({ page }) => {
  await mockBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: '+ Otro profesor' }).click();
  const office = page.getByTestId('ajustes-profesor');
  await expect(office).toContainText('Contrata a otro profesor');
  // Ni el Búho (ya es tu profesor) ni el Oso (es profesor de otra aula).
  await expect(office.getByRole('button', { name: 'Búho', exact: true })).toHaveCount(0);
  await office.getByRole('button', { name: 'León', exact: true }).click();
  await office.getByRole('button', { name: 'Contratar a León y elegir su proyecto…' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __teacher: unknown[] }).__teacher))
    .toContainEqual({ chooseRepo: 'nueva', hire: 'leon' });
  await expect(page.getByTestId('chat')).toContainText('Profesor León');
});

test('la terminal va en su pestaña del panel, con el chat a la vista', async ({ page }) => {
  await mockBridge(page);
  await page.goto('/');
  await page.getByRole('tab', { name: 'Terminal' }).click();
  await expect(page.getByTestId('terminal')).toContainText('Terminal en /Users/osel/proyecto');
  await page.getByRole('tab', { name: 'Proyecto' }).click();
  await expect(page.getByTestId('terminal')).toBeHidden();
  await page.getByRole('tab', { name: 'Terminal' }).click();
  await expect(page.getByTestId('terminal')).toBeVisible();
  // El chat del profesor sigue ahí al lado.
  await expect(page.getByLabel('Mensaje para el profesor')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __teacher: unknown[] }).__teacher))
    .toContainEqual({ terminal: 'profesor' });
});

test('puerta de decisión: propone su plan, lo ves en el chat y al seguir lo hace', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('modo', 'plan'));
  await mockBridge(page);
  await page.goto('/');
  const input = page.getByLabel('Mensaje para el profesor');
  await input.fill('Quiero que el login funcione con Enter');
  await input.press('Enter');
  const ficha = page.getByTestId('ficha');
  await expect(ficha).toContainText('lista para apuntar');
  await expect(ficha).toContainText('Puertano, empieza directamente');
  await ficha.getByLabel('Que proponga su plan antes de tocar nada').check();
  await expect(ficha).toContainText('Puertapropone su plan y espera a que decidas');
  await page.getByRole('button', { name: 'Apuntar en la pizarra' }).click();

  const calls = () => page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls);
  await expect.poll(async () => (await calls()).length).toBe(1);
  expect(((await calls())[0] as { prompt: string }).prompt).toContain('PLAN LISTO');

  const card = page.getByTestId('chat').getByTestId('aviso-T1');
  await expect(card).toContainText('propone su plan');
  await card.getByRole('button', { name: 'Responder →' }).click();
  const plan = page.getByTestId('puerta-T1');
  await expect(plan).toContainText('Escuchar Enter en el formulario de login');
  await plan.getByRole('button', { name: 'Seguir' }).click();
  await expect.poll(async () => (await calls()).length).toBe(2);
  expect((await calls())[1]).toMatchObject({
    taskId: 'T1',
    resume: { sessionId: 'sesion-abc-123', permission: { tool: 'Plan' } },
  });
  await expect(page.getByTestId('revision-T1')).toContainText('src/login.ts');
});

test('se comenta una línea del diff, viaja con «Pedir cambios» y se vuelve a la entrega anterior', async ({
  page,
}) => {
  await mockBridge(page);
  await loginTask(page);
  const review = page.getByTestId('revision-T1');
  await review.getByRole('button', { name: 'Ver cambios' }).click();
  await review.getByRole('button', { name: 'Comentar src/login.ts:2', exact: true }).click();
  await review.getByPlaceholder('Qué hay que cambiar aquí').fill('Usa la constante ENTER');
  await review.getByRole('button', { name: 'Añadir' }).click();
  await expect(review.getByTestId('comentario-linea')).toHaveText(/Usa la constante ENTER/);

  // Con comentarios basta: el texto es opcional.
  await review.getByRole('button', { name: 'Pedir cambios (1)' }).click();
  await expect(review.getByTestId('comentarios-T1')).toContainText('src/login.ts:2');
  await page.screenshot({ path: 'test-results/comentarios.png' });
  await review.getByRole('button', { name: 'Devolver a Capibara' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls.length))
    .toBe(2);
  const calls = await page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls);
  expect(JSON.stringify(calls[1])).toContain(
    'src/login.ts:2 («if (event.key === \\"Enter\\") entrar();»): Usa la constante ENTER',
  );

  // Segunda entrega: dos puntos de control, y se vuelve al primero.
  const points = page.getByTestId('revision-T1').getByTestId('puntos-de-control');
  await expect(points.getByRole('listitem')).toHaveCount(2);
  await points.getByRole('button', { name: 'Volver aquí' }).click();
  await expect(points.getByRole('listitem').first()).toContainText('ahora');
  const after = await page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls);
  expect(after[2]).toEqual({ restore: 'T1', branch: expect.any(String), sha: '1'.repeat(40) });
  await page.screenshot({ path: 'test-results/puntos.png' });
});

test('puertos abiertos, actualizar un CLI y el botón de la taza', async ({ page }) => {
  await mockBridge(page);
  await page.goto('/');
  const calls = () => page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls);

  // Abajo, la taza de café empieza apagada; al pulsarla, el Mac y la pantalla no se duermen.
  const coffee = page.getByTestId('cafe');
  await expect(coffee).toHaveText('Café');
  await expect(coffee).toHaveAttribute('aria-pressed', 'false');
  await coffee.click();
  await expect(coffee).toHaveText('Despierto');
  await expect(coffee).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('barra-estado').screenshot({ path: 'test-results/cafe.png' });
  // Al volver a pulsarla, se apaga.
  await coffee.click();
  await expect(coffee).toHaveText('Café');
  expect(await calls()).toEqual([{ awake: true }, { awake: false }]);

  // En Proyecto, el servidor que lanzó tu terminal: se abre o se para.
  await page.getByRole('tab', { name: 'Proyecto' }).click();
  const port = page.getByTestId('puerto-5173');
  await expect(port).toContainText(':5173');
  await expect(port).toContainText('node · tu terminal');
  await port.getByRole('button', { name: 'Abrir http://localhost:5173 en tu navegador' }).click();
  await port.getByRole('button', { name: 'Parar' }).click();
  await expect(page.getByTestId('puertos')).toContainText('Ninguno');
  expect((await calls()).slice(2)).toEqual([{ openPort: 5173 }, { stopPort: 4242 }]);

  // En los ajustes de la escuela, Codex tiene versión nueva y Claude Code está al día.
  await page.getByTestId('abrir-ajustes-escuela').click();
  await expect(page.getByTestId('cli-claude')).toContainText('al día');
  await page.getByTestId('cli-codex').getByRole('button', { name: 'Actualizar a 0.177.4' }).click();
  await expect(page.getByTestId('actualizado-codex')).toHaveText(
    'Actualizado: ahora tienes la 0.177.4.',
  );
  await expect(page.getByTestId('cli-codex')).toContainText('al día');
  await page.screenshot({ path: 'test-results/sistema.png' });
});

test('una automatización se prepara con el profesor y apunta su tarea cuando toca', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('destino', 'automatizacion');
    localStorage.setItem('repetir', '0 9 * * 1');
    localStorage.setItem('modo', 'lento');
  });
  await mockBridge(page);
  await page.goto('/');
  const input = page.getByLabel('Mensaje para el profesor');
  await input.fill('Cada lunes a las 9, revisa el login');
  await input.press('Enter');
  await expect(page.getByTestId('ficha')).toContainText('cada lunes a las 09:00');
  await page.getByRole('button', { name: 'Repetir cada lunes a las 09:00' }).click();
  await expect(page.getByTestId('chat')).toContainText('Automatización A1: «Arreglar el login»');

  await page.getByRole('button', { name: /Programadas/ }).click();
  const card = page.getByTestId('automatizacion-A1');
  await expect(card).toContainText('↻ cada lunes a las 09:00');
  await expect(card).toContainText('próxima: lun');
  await expect(card).toContainText('0 tareas creadas');
  await page.screenshot({ path: 'test-results/automatizacion.png' });

  // Pausada no suena; al reanudarla vuelve a contar.
  await card.getByRole('button', { name: 'Pausar' }).click();
  await expect(card).toContainText('en pausa');
  await card.getByRole('button', { name: 'Reanudar' }).click();
  await expect(card).toContainText('próxima: lun');

  // «Apuntar ya» crea su tarea sin esperar, y la coge un alumno.
  await card.getByRole('button', { name: 'Apuntar ya' }).click();
  await expect(card).toContainText('1 tarea creada · última: T1');
  await expect(page.getByTestId('pupitres')).toContainText('Trabajando');
  // Con T1 abierta, otra vez no amontona: se salta.
  await card.getByRole('button', { name: 'Apuntar ya' }).click();
  await expect(card).toContainText('1 tarea creada');

  await card.getByRole('button', { name: 'Borrar' }).click();
  await card.getByRole('button', { name: '¿Borrar? Sus tareas siguen' }).click();
  await expect(page.getByTestId('automatizaciones')).toContainText('Ninguna');
});

test('en el navegador de la app se señala un botón y se le pide el cambio al profesor', async ({
  page,
}) => {
  await mockBridge(page);
  await page.goto('/');
  const calls = () => page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls);

  // «Abrir» en un puerto lo abre dentro de la app, al lado del chat si está dividido.
  await page.getByRole('tab', { name: 'Proyecto' }).click();
  await page.getByTestId('puerto-5173').getByRole('button', { name: 'Abrir', exact: true }).click();
  const browser = page.getByTestId('navegador');
  await expect(browser).toBeVisible();
  await expect(browser.getByLabel('Dirección')).toHaveValue('http://localhost:5173/');
  expect(await calls()).toEqual([{ browserOpen: 'http://localhost:5173/' }]);
  // La página nativa va encima del hueco: la ventana le dice dónde.
  const bounds = await page.evaluate(
    () =>
      (window as unknown as { __browserBounds: { width: number; height: number } | null })
        .__browserBounds,
  );
  expect(bounds?.width).toBeGreaterThan(200);
  expect(bounds?.height).toBeGreaterThan(200);

  // Señalar: lo elegido sale con su selector, y tu petición va al profesor con dónde está.
  await browser.getByTestId('senalar').click();
  const selection = page.getByTestId('seleccion');
  await expect(selection).toContainText('form.login > button.primary «Entrar»');
  await selection.getByLabel('¿Qué quieres cambiar?').fill('Que el botón diga «Iniciar sesión»');
  await page.screenshot({ path: 'test-results/navegador.png' });
  await selection.getByRole('button', { name: 'Pedírselo al profesor' }).click();

  // Vuelve al profesor para ver cómo prepara la ficha; el navegador queda en su botón.
  await expect(page.getByTestId('ficha')).toContainText('lista para apuntar');
  await expect(page.getByTestId('chat')).toContainText('Que el botón diga «Iniciar sesión»');
  const asked = await page.evaluate(
    () => (window as unknown as { __teacher: { prompt: string }[] }).__teacher,
  );
  expect(asked[0]?.prompt).toContain('Que el botón diga «Iniciar sesión»');
  expect(asked[0]?.prompt).toContain(
    '📍 En el navegador (http://localhost:5173/), elemento señalado:',
  );
  expect(asked[0]?.prompt).toContain('`form.login > button.primary` «Entrar»');
  expect(
    await page.evaluate(() => (window as unknown as { __browserBounds: unknown }).__browserBounds),
  ).toBeNull();
  // Escondido no se cierra: su botón lo trae con la misma página.
  await page.getByTestId('abrir-navegador').click();
  await expect(browser.getByLabel('Dirección')).toHaveValue('http://localhost:5173/');
  await browser.getByRole('button', { name: 'Cerrar el navegador' }).click();
  await expect(browser).toHaveCount(0);
  expect(await calls()).toContainEqual({ browserClose: true });
});

test('ventana mínima, paleta y versiones de la entrega', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('chalk:anchos', JSON.stringify({ rail: 320, panel: 640 })),
  );
  await mockBridge(page);
  await loginTask(page);
  await expect(page.getByTestId('revision-T1')).toBeVisible();
  await page.getByRole('button', { name: 'Revisión completa' }).click();
  await expect(page.getByTestId('revision-T1')).toBeVisible();
  for (const width of [1920, 1440, 1280, 960]) {
    await page.setViewportSize({ width, height: width === 960 ? 600 : 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
  }
  await page.getByRole('button', { name: /← Cerrar/ }).click();
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog').getByRole('textbox').fill('Buscar archivo');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Buscar archivo' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('tab', { name: 'Proyecto' }).click();
  await page.getByTestId('archivos-proyecto').getByRole('button', { name: 'src/login.ts' }).click();
  const chooser = page.getByRole('dialog');
  await expect(chooser).toContainText('T1');
  await expect(chooser).toContainText('Copia local');
});

test('si la pizarra no se puede leer, lo dice y no guarda una vacía encima', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('modo', 'pizarra-rota'));
  await mockBridge(page);
  await page.goto('/');
  await expect(page.getByText('No he podido abrir tu pizarra')).toBeVisible();
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => sessionStorage.getItem('guardados'))).toBeNull();
});
