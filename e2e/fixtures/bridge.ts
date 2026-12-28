import type { Page } from '@playwright/test';

/**
 * Un puente de escritorio de mentira para las pruebas de navegador: hace de
 * proceso principal (CLI de los alumnos, profesor, git, SQLite) sin lanzar
 * ningún CLI ni gastar tokens. Solo existe aquí: la app de verdad no tiene
 * ningún modo simulado. Cada prueba elige su caso con claves de localStorage:
 *
 * - modo: «lento» (el primer turno no acaba y el aula se guarda en la pestaña),
 *   «permiso» (el primer turno se para a pedir permiso para la orden de «orden»).
 * - profe: «ninguno» (el proyecto aún no tiene profesor).
 * - repo: «ninguno» (todavía no hay proyecto elegido).
 * - destino y espera: a dónde va la ficha del profesor y a qué tarea espera.
 * - diff: «largo», «falla» o la marca de diff cortado (lo que devuelve git al revisar).
 * - falla-git: el error con el que falla «Publicar» en una entrega aprobada.
 * - limite: Claude al 96 % de sus 5 horas, que se reinician dentro de estos segundos.
 * - sin-sesion: el CLI («codex» o «claude») que no tiene la sesión iniciada.
 * - yo: «si» (el profesor decide hacer la tarea él mismo).
 */
export async function mockBridge(page: Page) {
  await page.addInitScript(() => {
    type Listener = (message: unknown) => void;
    // Como el proceso principal: todo numerado y en lotes (aquí, de uno en uno).
    const feed: Listener[] = [];
    let seq = 0;
    const toFeed = (item: Record<string, unknown>) =>
      feed.forEach((l) => l({ run: 'prueba', items: [{ seq: ++seq, ...item }] }));
    const calls: unknown[] = [];
    const signedIn = (cli: string) => localStorage.getItem('sin-sesion') !== cli;
    const opened = Date.now();
    /** Lo que cambia en el ordenador de mentira: versión de Codex, el puerto y el reposo. */
    const system = { codex: '0.174.0', portStopped: false, awake: false };
    const awakeListeners: ((state: unknown) => void)[] = [];
    const browserListeners: ((state: unknown) => void)[] = [];
    (window as unknown as { __calls: unknown[] }).__calls = calls;
    // Lo que se le pregunta al profesor va aparte de lo que se manda a los alumnos.
    const teacher: unknown[] = [];
    // Y los diffs que pide la revisión, para contar que no se piden dos veces.
    const patches: unknown[] = [];
    (window as unknown as { __patches: unknown[] }).__patches = patches;
    const conversations = new Map<string, { id: string; updatedAt: number; lines: unknown[] }>();
    (window as unknown as { __teacher: unknown[] }).__teacher = teacher;
    const dictation = () => {
      const ready = localStorage.getItem('dictado') === 'whisper';
      const mac = /Mac/.test(navigator.userAgent);
      const settings = JSON.parse(
        localStorage.getItem('dictado-ajustes') ??
          '{"engine":null,"language":"auto","model":"large-v3-turbo-q5_0"}',
      ) as { engine: string | null; language: string; model: string };
      const engine =
        settings.engine === 'mac' && mac ? 'mac' : ready ? 'whisper' : mac ? 'mac' : null;
      return {
        settings,
        engine,
        macAvailable: mac,
        whisperCli: ready ? '/opt/homebrew/bin/whisper-cli' : null,
        brewAvailable: true,
        downloaded: ready ? ['large-v3-turbo-q5_0'] : [],
        downloading: null,
        installing: false,
        error: null,
      };
    };
    // Un micro de mentira: un pitido, para grabar de verdad con MediaRecorder.
    if (navigator.mediaDevices) {
      navigator.mediaDevices.getUserMedia = () => {
        const context = new AudioContext();
        const tone = context.createOscillator();
        const out = context.createMediaStreamDestination();
        tone.connect(out);
        tone.start();
        return Promise.resolve(out.stream);
      };
    }
    (window as unknown as { chalk: unknown }).chalk = {
      // En modo lento el aula se guarda en la pestaña, para comprobar qué pasa al reabrir.
      setLanguage: () => Promise.resolve(),
      loadClassroom: () =>
        localStorage.getItem('modo') === 'pizarra-rota'
          ? Promise.reject(new Error('no se puede leer'))
          : Promise.resolve(
              ['lento', 'recorrido'].includes(localStorage.getItem('modo') ?? '')
                ? JSON.parse(sessionStorage.getItem('aula') ?? 'null')
                : null,
            ),
      saveClassroom: (state: unknown, alerts?: unknown) => {
        sessionStorage.setItem('guardados', '1');
        if (alerts) sessionStorage.setItem('avisos', JSON.stringify(alerts));
        if (['lento', 'recorrido'].includes(localStorage.getItem('modo') ?? ''))
          sessionStorage.setItem('aula', JSON.stringify(state));
        return Promise.resolve();
      },
      getRepo: () =>
        Promise.resolve(localStorage.getItem('repo') === 'ninguno' ? null : '/Users/osel/proyecto'),
      chooseRepo: (current: unknown, mode?: string, hire?: { animal: string }) => {
        teacher.push(
          hire ? { chooseRepo: mode, hire: hire.animal } : { chooseRepo: current !== undefined },
        );
        return Promise.resolve({
          path: '/Users/osel/otro',
          error: null,
          state: null,
          teacherMoved: !hire,
          hired: Boolean(hire),
        });
      },
      // Dos aulas: la tuya y la del Oso en «web», de vacaciones.
      onNoticeClick: (handle: (item: { repo: string; key: string }) => void) => {
        const listener = () => handle({ repo: '/Users/osel/proyecto', key: 'obsolete' });
        window.addEventListener('old-notice', listener);
        return () => window.removeEventListener('old-notice', listener);
      },
      listClassrooms: () =>
        Promise.resolve([
          { path: '/Users/osel/proyecto', animal: 'buho', vacation: false, current: true },
          {
            path: '/Users/osel/web',
            animal: 'oso',
            vacation: true,
            current: false,
            ...(localStorage.getItem('otra-decision')
              ? {
                  pending: [
                    {
                      taskId: 'T1',
                      key: 'permiso:T1:1',
                      kind: 'permiso',
                      title: 'Revisar el checkout',
                      owner: 'Oso',
                    },
                  ],
                  savedAt: 1788820000000,
                }
              : {}),
          },
        ]),
      openClassroom: (path: string) => {
        teacher.push({ openClassroom: path });
        return Promise.resolve({ path, error: null, state: null, teacherMoved: false });
      },
      setVacation: (on: boolean) => {
        teacher.push({ vacation: on });
        return Promise.resolve();
      },
      retireTeacher: () => {
        teacher.push({ retire: true });
        return Promise.resolve(localStorage.getItem('jubilar') === 'sí');
      },
      // La terminal de mentira solo dice dónde se abriría.
      openTerminal: () => {
        teacher.push({ terminal: 'profesor' });
        return Promise.resolve({ replay: 'hola\r\n', cwd: '/Users/osel/proyecto' });
      },
      writeTerminal: () => Promise.resolve(),
      resizeTerminal: () => Promise.resolve(),
      closeTerminal: () => Promise.resolve(),
      onTerminalData: () => () => undefined,
      onTerminalExit: () => () => undefined,
      cliStatus: () =>
        Promise.resolve({
          codex: { version: system.codex, model: 'gpt-6.2-sol', signedIn: signedIn('codex') },
          claude: { version: '2.1.337', model: null, signedIn: signedIn('claude') },
          sandbox: localStorage.getItem('sandbox') ?? 'ok',
        }),
      about: () => Promise.resolve({ version: '1.0.0', electron: '45.6.1' }),
      openLegal: () => Promise.resolve(true),
      // Codex tiene una versión nueva; Claude Code está al día.
      cliVersions: () =>
        Promise.resolve({
          codex: {
            installed: system.codex,
            latest: '0.177.4',
            how: 'npm install --global @openai/codex@latest',
          },
          claude: { installed: '2.1.337', latest: '2.1.337', how: 'claude update' },
        }),
      setupSandbox: () => {
        calls.push({ setupSandbox: true });
        const refused = localStorage.getItem('permiso-windows') === 'no';
        if (!refused) localStorage.setItem('sandbox', 'windows');
        return Promise.resolve({ ok: !refused, output: refused ? 'canceled by the user' : '' });
      },
      updateCli: (provider: string) => {
        calls.push({ update: provider });
        system.codex = '0.177.4';
        return Promise.resolve({ ok: true, version: '0.177.4', output: 'changed 1 package' });
      },
      // Un servidor de desarrollo que lanzó tu terminal.
      listPorts: () =>
        Promise.resolve(
          system.portStopped ? [] : [{ port: 5173, pid: 4242, command: 'node', taskId: null }],
        ),
      openPort: (port: number) => {
        calls.push({ openPort: port });
        return Promise.resolve();
      },
      stopPort: (pid: number) => {
        calls.push({ stopPort: pid });
        system.portStopped = true;
        return Promise.resolve({ ok: true, error: null });
      },
      // Como SQLite: sobreviven a recargar la página.
      getPrefs: () =>
        Promise.resolve(
          Object.fromEntries(
            Object.keys(localStorage)
              .filter((k) => k.startsWith('fixture-pref:'))
              .map((k) => [k.slice('fixture-pref:'.length), localStorage.getItem(k) ?? '']),
          ),
        ),
      setPref: (key: string, value: string | null) => {
        if (value === null) localStorage.removeItem('fixture-pref:' + key);
        else localStorage.setItem('fixture-pref:' + key, value);
        return Promise.resolve();
      },
      getAwake: () => Promise.resolve({ active: system.awake }),
      setAwake: (on: boolean) => {
        calls.push({ awake: on });
        system.awake = on;
        const state = { active: on };
        awakeListeners.forEach((listener) => listener(state));
        return Promise.resolve(state);
      },
      onAwake: (listener: (state: unknown) => void) => {
        awakeListeners.push(listener);
        return () => undefined;
      },
      repoFiles: (query?: string) => {
        if (query && localStorage.getItem('slow-search')) {
          return new Promise((resolve) =>
            setTimeout(
              () => resolve({ files: [query + '.ts'], total: 1, changed: [] }),
              query === 'previous' ? 550 : 5,
            ),
          );
        }
        return Promise.resolve({
          files: ['README.md', 'src/login.ts'],
          total: 2,
          changed: ['src/login.ts'],
        });
      },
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
      getLevels: () => {
        const saved = localStorage.getItem('niveles');
        return Promise.resolve(saved ? (JSON.parse(saved) as unknown) : null);
      },
      setLevels: (table: unknown) => {
        localStorage.setItem('niveles', JSON.stringify(table));
        teacher.push({ setLevels: table });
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
        if (file && localStorage.getItem('multi-file'))
          file.content = 'version-' + (source.taskId ?? 'Copia local');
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
        const say = (event: unknown) => toFeed({ taskId, type: 'evento', event });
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
          toFeed({
            taskId,
            type: 'fin',
            result: {
              ok: true,
              // En modo permiso, el primer turno se para a pedir «npm install zod»
              // (o la orden que diga la prueba).
              // En modo plan, el primer turno se para en la puerta de decisión con su plan.
              ...(localStorage.getItem('modo') === 'plan' && calls.length === 1
                ? {
                    sessionId: 'sesion-abc-123',
                    permission: {
                      tool: 'Plan',
                      command: 'Seguir con el plan que propone',
                      reason: 'Ha propuesto su plan.',
                      what: 'Seguir con el plan que propone',
                    },
                  }
                : {}),
              ...(localStorage.getItem('modo') === 'permiso' && calls.length === 1
                ? {
                    sessionId: 'sesion-abc-123',
                    permission: {
                      tool: 'Bash',
                      command: localStorage.getItem('orden') ?? 'npm install zod',
                      // La app lo marca cuando el alumno no ha tocado las dependencias.
                      trustedInstall: localStorage.getItem('orden') === 'npm ci',
                      reason: 'para las pruebas',
                    },
                  }
                : {}),
              summary:
                localStorage.getItem('modo') === 'plan' && calls.length === 1
                  ? '1. Escuchar Enter en el formulario de login.'
                  : 'He arreglado el login con Enter.',
              error: null,
              usage: { inputTokens: 12000, cachedTokens: 8000, outputTokens: 400, costUsd: null },
              files: [{ path: 'src/login.ts', added: 4, removed: 1 }],
              // Una foto distinta en cada turno: cada entrega es un punto de control.
              snapshot: {
                sha: String(calls.length).repeat(40),
                tree: String(calls.length).repeat(40),
              },
            },
          });
        }, 600);
        return Promise.resolve();
      },
      stopAgent: () => Promise.resolve(),
      // «diff»: «largo» (cientos de líneas), «falla» (solo la primera vez) o cómo acaba uno cortado.
      taskPatch: (taskId: string, options?: { index: number; base: string; sha: string }) => {
        patches.push({ taskId, ...options });
        const mode = localStorage.getItem('diff');
        if (mode === 'falla' && patches.length === 1)
          return Promise.reject(new Error('git no responde'));
        const more =
          mode === 'largo'
            ? Array.from({ length: 300 }, (_, i) => `+const paso${i} = ${i};`)
            : mode?.startsWith('… (')
              ? [mode]
              : [];
        return Promise.resolve(
          [
            'diff --git a/src/login.ts b/src/login.ts',
            '--- a/src/login.ts',
            '+++ b/src/login.ts',
            '@@ -1,2 +1,2 @@',
            ' const form = document.forms[0];',
            '-form.onsubmit = go;',
            '+ if (event.key === "Enter") entrar();',
            ...more,
          ].join('\n'),
        );
      },
      restoreCheckpoint: (taskId: string, branch: string, sha: string) => {
        calls.push({ restore: taskId, branch, sha });
        return Promise.resolve({
          ok: true,
          changes: [{ path: 'src/login.ts', added: 1, removed: 0 }],
          saved: null,
        });
      },
      confirmTask: (taskId: string, message: string) => {
        calls.push({ confirm: taskId, message });
        if (localStorage.getItem('modo') === 'recorrido')
          return Promise.resolve({
            ok: true,
            error: null,
            commit: 'a'.repeat(40),
            branch: 'tarea/t1-login',
            base: 'main',
          });
        return Promise.resolve({ ok: true, error: null });
      },
      // Los pasos tras aprobar; «falla-git» en localStorage hace que publicar falle.
      integrate: (_repo: string, taskId: string, _commit: string, operation: string) => {
        calls.push({ integrate: taskId, operation });
        if (operation === 'push' && localStorage.getItem('falla-git'))
          return Promise.reject(new Error(localStorage.getItem('falla-git') ?? ''));
        return Promise.resolve({
          status: 'pending',
          text:
            operation === 'pr'
              ? 'https://github.com/OselkoNico/chalkteacher-orchestrator/pull/123'
              : operation === 'inspect'
                ? '✓\n src/login.ts      | 11 ++++++++---\n src/login.test.ts |  4 ++++\n 2 files changed, 12 insertions(+), 3 deletions(-)'
                : '✓ ' + operation,
        });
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
            { value: 'opus', label: 'Opus' },
            { value: 'sonnet', label: 'Sonnet' },
          ],
          codex: [
            { value: 'gpt-6.2-sol', label: 'GPT-6.2-Sol' },
            { value: 'gpt-6.2-astra', label: 'GPT-6.2-Astra' },
          ],
        }),
      // El historial vive en la página: se pierde al recargar, como una base nueva.
      listConversations: () =>
        Promise.resolve(
          [...conversations.values()]
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .map(({ lines, ...rest }) => ({ ...rest, count: lines.length })),
        ),
      getConversation: (id: string) => Promise.resolve(conversations.get(id) ?? null),
      saveConversation: (session: { id: string; updatedAt: number; lines: unknown[] }) => {
        conversations.set(session.id, session);
        return Promise.resolve();
      },
      getTeacherMemory: () => Promise.resolve({ general: '', proyecto: '' }),
      // Una skill en el proyecto; el profesor solo ve su resumen.
      teacherSkills: () =>
        Promise.resolve([
          {
            name: 'release-notes',
            description: 'Write the release notes from merged PRs.',
            path: '.claude/skills/release-notes/SKILL.md',
          },
        ]),
      getPrincipal: () => Promise.resolve(localStorage.getItem('director') ?? 'Osel'),
      setPrincipal: (name: string) => {
        teacher.push({ principal: name });
        localStorage.setItem('director', name);
        return Promise.resolve();
      },
      startDictation: () => {
        teacher.push({ dictation: true });
        return Promise.resolve(true);
      },
      // Tu cuenta vía gh: conectada con dos repos, o sin sesión con «github»=«sin-sesion».
      githubAccount: () =>
        Promise.resolve(
          localStorage.getItem('github') === 'sin-sesion'
            ? { connected: false, reason: 'sin-sesion' }
            : {
                connected: true,
                login: 'OselkoNico',
                repos: [
                  {
                    fullName: 'OselkoNico/chalkteacher-orchestrator',
                    private: false,
                    description: 'Chalkteacher',
                    updatedAt: '2026-12-16T10:00:00Z',
                  },
                  {
                    fullName: 'OselkoNico/porfolio',
                    private: true,
                    description: null,
                    updatedAt: '2026-12-01T10:00:00Z',
                  },
                ],
              },
        ),
      // Dictado: «dictado»=«whisper» deja Whisper listo (CLI y modelo bajado).
      dictationStatus: () => Promise.resolve(dictation()),
      saveDictation: (settings: Record<string, unknown>) => {
        teacher.push({ saveDictation: settings });
        localStorage.setItem('dictado-ajustes', JSON.stringify(settings));
        return Promise.resolve(dictation());
      },
      downloadWhisperModel: (model: string) => {
        teacher.push({ downloadWhisper: model });
        return Promise.resolve(dictation());
      },
      cancelWhisperDownload: () => Promise.resolve(),
      removeWhisperModel: () => Promise.resolve(dictation()),
      installWhisper: () => {
        teacher.push({ installWhisper: true });
        return Promise.resolve(dictation());
      },
      onDictation: () => () => undefined,
      microphoneAccess: () => Promise.resolve(true),
      transcribe: (wav: Uint8Array) => {
        teacher.push({ transcribe: wav.length > 44 });
        // Tarda un poco, como Whisper de verdad, para ver el aviso de «Transcribiendo».
        return new Promise((resolve) =>
          setTimeout(() => resolve({ ok: true, text: 'revisa la tarea tres' }), 600),
        );
      },
      cloneRepo: (source: string, current: unknown) => {
        teacher.push({ cloneRepo: source, current: current !== undefined });
        return Promise.resolve({
          path: '/Users/osel/clonado',
          error: null,
          state: null,
          teacherMoved: true,
        });
      },
      setTeacherMemory: (memory: unknown) => {
        teacher.push({ memory });
        return Promise.resolve();
      },
      onTeacherActivity: () => () => undefined,
      // Claude al 86 % de sus 5 horas (aviso) y Codex sin dato de 5 horas, solo el semanal.
      getLimits: () =>
        Promise.resolve({
          claude: {
            fiveHour: localStorage.getItem('limite')
              ? {
                  usedPercent: 96,
                  resetsAt: opened + Number(localStorage.getItem('limite')) * 1000,
                }
              : { usedPercent: 86, resetsAt: Date.now() + 2 * 3600_000 },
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
      onClis: () => () => undefined,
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
                usage: {
                  inputTokens: 900,
                  // «contexto»: un turno que ya arrastra mucho, para probar la compresión.
                  cachedTokens: localStorage.getItem('contexto') === 'grande' ? 150_000 : 9000,
                  outputTokens: 300,
                  costUsd: 0.03,
                },
                answer: {
                  reply: 'He mirado `src/login.ts`. La ficha está **lista**.',
                  ready: true,
                  doItMyself: localStorage.getItem('yo') === 'si',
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
                    repeat: localStorage.getItem('repetir'),
                  },
                },
              }),
            150,
          ),
        );
      },
      onAgentFeed: (listener: Listener) => {
        feed.push(listener);
        return () => undefined;
      },
      agentSnapshot: () => Promise.resolve({ run: 'prueba', running: [], items: [] }),
      answerAgent: () => Promise.resolve(),
      discardTask: () => Promise.resolve({ ok: true, error: null }),
      // El navegador de la app: la página la pinta el proceso principal, aquí solo se apunta.
      browser: {
        open: (url: string) => {
          calls.push({ browserOpen: url });
          const state = {
            url: /^\d+$/.test(url) ? `http://localhost:${url}/` : url,
            title: 'Mi app',
            loading: false,
            canGoBack: false,
            canGoForward: false,
            error: null,
          };
          browserListeners.forEach((listener) => listener(state));
          return Promise.resolve({ ok: true, error: null });
        },
        setBounds: (bounds: unknown) => {
          (window as unknown as { __browserBounds: unknown }).__browserBounds = bounds;
          return Promise.resolve();
        },
        go: () => Promise.resolve(),
        pick: () =>
          Promise.resolve({
            kind: 'elemento',
            url: 'http://localhost:5173/',
            rect: { x: 10, y: 10, width: 120, height: 32 },
            viewport: { width: 800, height: 600 },
            elements: [
              {
                selector: 'form.login > button.primary',
                tag: 'button',
                text: 'Entrar',
                html: '<button class="primary">Entrar</button>',
              },
            ],
            image: null,
          }),
        cancelPick: () => Promise.resolve(),
        openOutside: () => Promise.resolve(),
        close: () => {
          calls.push({ browserClose: true });
          return Promise.resolve();
        },
        onState: (listener: (state: unknown) => void) => {
          browserListeners.push(listener);
          return () => undefined;
        },
      },
    };
  });
}
