import type { Page } from '@playwright/test';
import { createClassroom } from '../../src/core/classroom';
import { reducer } from '../../src/core/engine';
import type { ClassroomState, Task } from '../../src/core/types';

/** Un informe con de todo: títulos, código, tabla y enlaces a archivos. */
export const REPORT = [
  '## El login ya funciona con Enter',
  '',
  'Ahora `onKeyDown` llama a **la misma función** que el botón, en [login.ts](src/login.ts).',
  '',
  '- `npm test` pasa entero',
  '- No he tocado `package.json`',
  '',
  '| Archivo | Cambio |',
  '| --- | --- |',
  '| `src/login.ts` | Escucha Enter |',
  '',
  '```',
  "form.addEventListener('keydown', submit);",
  '```',
].join('\n');

const checkpoint = (n: number, kind: 'entrega', at: number) => ({
  sha: String(n).repeat(40),
  tree: String(n + 4).repeat(40),
  files: 2,
  added: 12,
  removed: 3,
  at,
  kind,
});

/**
 * Un aula con un caso de cada: T1 entrega archivos (dos versiones), T2 pide
 * permiso, T3 se quedó a medias, T4 entrega solo un informe y T5 no pudo acabar.
 */
export function busyRoom(now = Date.parse('2026-12-17T10:00:00Z')): ClassroomState {
  let state = createClassroom();
  const titles = [
    'Escuchar Enter en el formulario de login',
    'Añadir validación con Zod',
    'Mejorar los textos de error',
    'Revisar la caducidad de la sesión',
    'Actualizar la guía de instalación',
  ];
  for (const [i, title] of titles.entries())
    state = reducer(state, {
      type: 'createTask',
      now,
      input: {
        title,
        providerId: i === 2 ? 'claude' : 'codex',
        assignedAgentId: null,
        dependsOn: [],
        zone: 'zona-' + i,
        start: 'idea',
        scheduledAt: null,
      },
    });
  const changes: Partial<Task>[] = [
    {
      status: 'en_revision',
      branch: 'tarea/t1-login',
      files: ['src/login.ts', 'src/login.test.ts'],
      changes: [
        { path: 'src/login.ts', added: 8, removed: 3 },
        { path: 'src/login.test.ts', added: 4, removed: 0 },
      ],
      attempts: 1,
      summary: REPORT,
      doneWhen: 'Enter envía el formulario una sola vez.',
      checkpoints: [checkpoint(1, 'entrega', now - 60_000), checkpoint(2, 'entrega', now)],
      checks: [{ command: 'npm test', ok: true, runs: 1 }],
    },
    {
      status: 'en_marcha',
      agentId: 'codex-1',
      sessionId: 'sesion-2',
      attempts: 1,
      permission: {
        tool: 'Bash',
        command: 'npm install zod',
        reason: 'Hace falta para validar el formulario.',
        what: 'Instalar una dependencia',
        state: 'pendiente',
      } as Task['permission'],
    },
    {
      status: 'en_marcha',
      agentId: 'claude-1',
      sessionId: 'sesion-3',
      attempts: 1,
      interruption: 'esperando',
    },
    { status: 'en_revision', attempts: 1, summary: REPORT },
    { status: 'idea', attempts: 1, failure: 'El CLI se cerró antes de terminar.' },
  ];
  for (const [i, change] of changes.entries()) {
    const task = state.tasks[i];
    if (!task) throw new Error('Falta la tarea de prueba');
    Object.assign(task, { agentId: change.status === 'en_revision' ? 'codex-2' : null }, change);
  }
  for (const agent of state.agents) {
    const task = state.tasks.find((t) => t.agentId === agent.id && t.status === 'en_marcha');
    agent.currentTaskId = task?.id ?? null;
  }
  return state;
}

/** Abre la app con esta aula ya guardada. Llamar antes de `goto`. */
export async function openRoom(
  page: Page,
  state: ClassroomState,
  settings: Record<string, string> = {},
) {
  await page.addInitScript(
    ([data, extra]) => {
      if (sessionStorage.getItem('aula')) return;
      localStorage.setItem('modo', 'lento');
      for (const [key, value] of Object.entries(extra)) localStorage.setItem(key, value);
      sessionStorage.setItem('aula', JSON.stringify(data));
    },
    [state, settings] as const,
  );
}
