import { describe, expect, it } from 'vitest';
import { createClassroom } from './classroom';
import { reducer, type Action } from './engine';
import type { RunResult } from './live';
import {
  feedbackFor,
  MAX_CHECKPOINTS,
  parsePatch,
  withCheckpoint,
  type Checkpoint,
} from './review';
import type { ClassroomState } from './types';

const PATCH = [
  'diff --git a/src/login.ts b/src/login.ts',
  'index 1111111..2222222 100644',
  '--- a/src/login.ts',
  '+++ b/src/login.ts',
  '@@ -10,3 +10,3 @@ export function login() {',
  '   const user = read();',
  '-  if (event.key === "Enter") go();',
  '+  if (event.key === "Enter") enter();',
  '   return user;',
  'diff --git a/nuevo.md b/nuevo.md',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/nuevo.md',
  '@@ -0,0 +1 @@',
  '+# Nuevo',
  '',
].join('\n');

const sha = (c: string) => c.repeat(40);

function point(tree: string, kind: Checkpoint['kind'] = 'entrega'): Checkpoint {
  return { sha: sha(tree), tree: sha(tree), at: 1, kind, added: 1, removed: 0, files: 1 };
}

describe('el diff línea a línea', () => {
  it('cada línea sabe su archivo y su número, en el lado nuevo o en el viejo', () => {
    const lines = parsePatch(PATCH);
    const anchored = lines.filter((l) => l.anchor);
    expect(anchored.map((l) => [l.path, l.kind, l.anchor])).toEqual([
      ['src/login.ts', 'contexto', { line: 10, removed: false }],
      ['src/login.ts', 'quitada', { line: 11, removed: true }],
      ['src/login.ts', 'añadida', { line: 11, removed: false }],
      ['src/login.ts', 'contexto', { line: 12, removed: false }],
      ['nuevo.md', 'añadida', { line: 1, removed: false }],
    ]);
    // Las cabeceras se ven, pero no se comentan.
    expect(lines.find((l) => l.text === '--- a/src/login.ts')).toMatchObject({ anchor: null });
  });

  it('sin diff, no hay líneas', () => {
    expect(parsePatch('')).toEqual([]);
  });
});

describe('lo que le llega al alumno al pedir cambios', () => {
  const comment = {
    id: 'c1',
    path: 'src/login.ts',
    line: 11,
    removed: false,
    quote: 'if (event.key === "Enter") enter();',
    text: 'Usa la constante ENTER',
  };

  it('tu texto y tus comentarios, como lista corta', () => {
    expect(feedbackFor('Faltan pruebas', [comment], null)).toBe(
      'Faltan pruebas\n\nComentarios en líneas del diff:\n- src/login.ts:11 («if (event.key === "Enter") enter();»): Usa la constante ENTER',
    );
  });

  it('si volviste a un punto de control, se lo dice primero', () => {
    const text = feedbackFor('', [{ ...comment, removed: true }], 1);
    expect(text).toMatch(/^Antes de nada: .* punto de control 1/);
    expect(text).toContain('src/login.ts:11 (línea quitada)');
  });
});

describe('puntos de control', () => {
  it('no repite una foto igual a la última y olvida las más viejas', () => {
    expect(withCheckpoint([point('a')], point('a'))).toHaveLength(1);
    let list: Checkpoint[] = [];
    for (let i = 0; i < MAX_CHECKPOINTS + 3; i++) {
      list = withCheckpoint(list, point(i.toString(16)));
    }
    expect(list).toHaveLength(MAX_CHECKPOINTS);
    expect(list[0]?.tree).toBe(sha('3'));
  });
});

// ---------------------------------------------------------------------------
// En el motor
// ---------------------------------------------------------------------------

const T0 = 1_000_000;

function run(state: ClassroomState, ...actions: Action[]): ClassroomState {
  return actions.reduce((s, action) => reducer(s, action), state);
}

function delivered(tree: string, files = [{ path: 'src/login.ts', added: 2, removed: 1 }]): Action {
  const result: RunResult = {
    ok: true,
    summary: 'Hecho.',
    error: null,
    usage: null,
    files,
    sessionId: 'sesion-1',
    permission: null,
    snapshot: { sha: sha(tree), tree: sha(tree) },
  };
  return { type: 'realFinished', now: T0 + 10, taskId: 'T1', result };
}

function inReview(): ClassroomState {
  return run(
    createClassroom(),
    {
      type: 'createTask',
      now: T0,
      input: {
        title: 'Login con Enter',
        providerId: 'codex',
        assignedAgentId: 'codex-1',
        dependsOn: [],
        zone: 'login',
        start: 'ahora',
        scheduledAt: null,
      },
    },
    delivered('a'),
  );
}

const comment = (id: string) => ({
  type: 'addReviewComment' as const,
  now: T0,
  taskId: 'T1',
  comment: { id, path: 'src/login.ts', line: 11, removed: false, quote: 'x', text: 'Cámbialo' },
});

describe('revisar en el motor', () => {
  it('cada entrega con cambios guarda su punto de control', () => {
    const state = inReview();
    expect(state.tasks[0]).toMatchObject({ status: 'en_revision' });
    expect(state.tasks[0]?.checkpoints).toMatchObject([
      { sha: sha('a'), kind: 'entrega', added: 2 },
    ]);
  });

  it('los comentarios bastan para pedir cambios, viajan con ellos y se vacían', () => {
    let state = run(inReview(), comment('c1'), comment('c2'), {
      type: 'removeReviewComment',
      now: T0,
      taskId: 'T1',
      commentId: 'c2',
    });
    expect(state.tasks[0]?.reviewComments).toHaveLength(1);
    state = run(state, { type: 'requestChanges', now: T0 + 20, taskId: 'T1', feedback: '' });
    const task = state.tasks[0];
    expect(task?.status).not.toBe('en_revision');
    expect(task?.changesRequested).toContain('- src/login.ts:11 («x»): Cámbialo');
    expect(task?.reviewComments).toEqual([]);
  });

  it('sin texto ni comentarios, no se devuelve', () => {
    const state = run(inReview(), {
      type: 'requestChanges',
      now: T0,
      taskId: 'T1',
      feedback: ' ',
    });
    expect(state.tasks[0]?.status).toBe('en_revision');
  });

  it('volver a un punto de control cambia sus cambios, guarda lo de antes y se le avisa', () => {
    // Segunda entrega tras pedir cambios.
    let state = run(
      inReview(),
      { type: 'requestChanges', now: T0 + 20, taskId: 'T1', feedback: 'Más corto' },
      { type: 'tick', now: T0 + 30 },
    );
    expect(state.tasks[0]?.status).toBe('en_marcha');
    state = run(state, delivered('b', [{ path: 'src/login.ts', added: 9, removed: 4 }]));
    expect(state.tasks[0]?.checkpoints.map((c) => c.tree)).toEqual([sha('a'), sha('b')]);

    // Vuelves a la primera; lo de ahora (editado a mano) queda como otro punto.
    state = run(state, {
      type: 'checkpointRestored',
      now: T0 + 40,
      taskId: 'T1',
      sha: sha('a'),
      changes: [{ path: 'src/login.ts', added: 2, removed: 1 }],
      saved: { sha: sha('c'), tree: sha('c') },
    });
    const task = state.tasks[0];
    expect(task?.checkpoints.map((c) => c.kind)).toEqual(['entrega', 'entrega', 'antes_de_volver']);
    expect(task).toMatchObject({ restoredTo: sha('a'), changes: [{ added: 2 }] });

    state = run(state, {
      type: 'requestChanges',
      now: T0 + 50,
      taskId: 'T1',
      feedback: 'Otra vez',
    });
    expect(state.tasks[0]?.changesRequested).toMatch(/^Antes de nada: .*punto de control 1/);
  });

  it('no vuelve a un punto que no es suyo', () => {
    const state = run(inReview(), {
      type: 'checkpointRestored',
      now: T0,
      taskId: 'T1',
      sha: sha('f'),
      changes: [],
      saved: null,
    });
    expect(state.tasks[0]?.restoredTo).toBeNull();
  });
});
