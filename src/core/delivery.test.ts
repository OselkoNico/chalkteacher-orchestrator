import { describe, expect, it } from 'vitest';
import { createEmptyClassroom } from './demo';
import { reducer, type Action } from './engine';
import {
  checksSummary,
  isCheckCommand,
  nextPhase,
  pendingFiles,
  recordCheck,
  taskPhase,
  testCommand,
  testRun,
} from './delivery';
import type { LiveEvent, RunResult } from './live';
import type { ClassroomState } from './types';

const T0 = 1_000_000;

function run(state: ClassroomState, ...actions: Action[]): ClassroomState {
  return actions.reduce(reducer, state);
}

/** Capibara (Codex) real con T1 en marcha. */
function working(): ClassroomState {
  return run(
    createEmptyClassroom(),
    { type: 'setAgentReal', now: T0, agentId: 'codex-1', real: true },
    {
      type: 'createTask',
      now: T0,
      input: {
        title: 'Cambiar el saludo',
        providerId: 'codex',
        assignedAgentId: 'codex-1',
        dependsOn: [],
        zone: 'portada',
        start: 'ahora',
        scheduledAt: null,
      },
    },
  );
}

const tool = (t: 'Leer' | 'Editar' | 'Terminal' | 'Buscar', target: string, detail = '') =>
  ({ kind: 'herramienta', tool: t, target, detail }) satisfies LiveEvent;

const activity = (event: LiveEvent): Action => ({
  type: 'realActivity',
  now: T0,
  taskId: 'T1',
  event,
});

const delivered: RunResult = {
  ok: true,
  summary: 'Hecho.',
  error: null,
  usage: null,
  files: [{ path: 'saludo.ts', added: 1, removed: 1 }],
  sessionId: 'sesion-123',
  permission: null,
};

describe('qué órdenes son pruebas', () => {
  it.each([
    'npm test',
    'npm run test:unit',
    'pnpm test -- --run',
    'npx vitest run src/a.test.ts',
    "/bin/zsh -lc 'npm test'",
    "'npm test'",
    'npm test 2>&1 | tail -15',
    'cd web && CI=1 npm test',
    'pytest -q',
    'python -m pytest tests',
    'go test ./...',
    'cargo test',
    'node --test',
    'npx playwright test',
  ])('«%s» es una prueba', (command) => {
    expect(testCommand(command)).not.toBeNull();
  });

  it.each(['npm install', 'ls src', 'git status', 'cat test/a.ts', 'npm run build', 'tsc -b'])(
    '«%s» no es una prueba',
    (command) => {
      expect(testCommand(command)).toBeNull();
    },
  );

  it('se queda con la parte que prueba, sin el envoltorio', () => {
    expect(testCommand("/bin/zsh -lc 'cd web && npm test'")).toBe('npm test');
    expect(testCommand('npx vitest run')).toBe('vitest run');
    // Codex ya sin el shell, solo con comillas, y las redirecciones fuera.
    expect(testCommand("'npm test'")).toBe('npm test');
    expect(testCommand('"npm test"')).toBe('npm test');
    expect(testCommand('npm test 2>&1 | tail -15')).toBe('npm test');
    expect(testCommand('npm test > salida.txt')).toBe('npm test');
  });

  it('tipos, lint y compilar también son comprobar, aunque no sean pruebas', () => {
    expect(isCheckCommand('npm run lint')).toBe(true);
    expect(isCheckCommand('tsc -b')).toBe(true);
    expect(isCheckCommand('npm install')).toBe(false);
  });
});

describe('el resultado de una ejecución de pruebas', () => {
  it('con la salida a otra orden (| tail) el resultado no se sabe', () => {
    expect(testRun('npm test 2>&1 | tail -15', true)).toEqual({ command: 'npm test', ok: null });
    expect(testRun('npm test', false)).toEqual({ command: 'npm test', ok: false });
    expect(testRun('npm test || echo falló', true)).toEqual({ command: 'npm test', ok: true });
    expect(testRun('ls | head', true)).toBeNull();
  });
});

describe('la línea de pruebas de una entrega', () => {
  it('la misma orden suma una vez y cuenta su último resultado', () => {
    let checks = recordCheck([], 'npm test', false);
    checks = recordCheck(checks, 'npm test', true);
    expect(checks).toEqual([{ command: 'npm test', runs: 2, ok: true }]);
    expect(checksSummary(checks)).toEqual({
      text: 'Pruebas que ejecutó: ✓ npm test (2 veces, cuenta la última)',
      tone: 'bien',
    });
  });

  it('sin pruebas lo dice, y si la última falló sale en rojo', () => {
    expect(checksSummary([]).tone).toBe('nada');
    expect(checksSummary([{ command: 'npm test', runs: 1, ok: false }]).tone).toBe('mal');
    // Sin resultado conocido no se da por buena.
    expect(checksSummary([{ command: 'npm test', runs: 1, ok: null }])).toEqual({
      text: 'Pruebas que ejecutó: ? npm test',
      tone: 'nada',
    });
  });
});

describe('la fase del alumno', () => {
  it('explora, implementa y comprueba según sus herramientas', () => {
    let phase = nextPhase(null, tool('Leer', 'a.ts'));
    expect(phase).toBe('explorando');
    phase = nextPhase(phase, tool('Editar', 'a.ts'));
    expect(phase).toBe('implementando');
    // Releer mientras cambia código sigue siendo implementar.
    phase = nextPhase(phase, tool('Leer', 'b.ts'));
    expect(phase).toBe('implementando');
    phase = nextPhase(phase, tool('Terminal', 'npm test'));
    expect(phase).toBe('comprobando');
    // Arreglar lo que falló es implementar otra vez.
    expect(nextPhase(phase, tool('Editar', 'a.ts'))).toBe('implementando');
    // Una orden cualquiera no cambia la fase.
    expect(nextPhase('implementando', tool('Terminal', 'ls'))).toBe('implementando');
  });

  it('el motor la apunta en la tarea y la quita al entregar', () => {
    let state = working();
    const first = (s: ClassroomState) => {
      const task = s.tasks[0];
      if (!task) throw new Error('sin tarea');
      return task;
    };
    expect(taskPhase(first(state))).toBe('explorando');
    state = run(state, activity(tool('Editar', 'saludo.ts')));
    expect(state.tasks[0]?.phase).toBe('implementando');
    state = run(state, activity(tool('Terminal', 'npm test', 'falló (1)')));
    expect(state.tasks[0]?.phase).toBe('comprobando');
    state = run(state, { type: 'realFinished', now: T0, taskId: 'T1', result: delivered });
    expect(state.tasks[0]?.phase).toBeNull();
    expect(taskPhase(first(state))).toBeNull();
  });
});

describe('pruebas de verdad en el motor', () => {
  it('Codex: cuenta la orden con su resultado al terminar', () => {
    const state = run(
      working(),
      activity(tool('Terminal', "/bin/zsh -lc 'npm test'", 'falló (1)')),
      activity(tool('Terminal', "/bin/zsh -lc 'npm test'", 'bien')),
      activity(tool('Terminal', "/bin/zsh -lc 'ls'", 'bien')),
    );
    expect(state.tasks[0]?.checks).toEqual([{ command: 'npm test', runs: 2, ok: true }]);
  });

  it('Claude Code: la orden llega sin resultado y el resultado llega aparte', () => {
    const state = run(
      working(),
      activity(tool('Terminal', 'npx vitest run')),
      activity({ kind: 'resultado', command: 'npx vitest run', ok: false }),
    );
    expect(state.tasks[0]?.checks).toEqual([{ command: 'vitest run', runs: 1, ok: false }]);
  });

  it('cada vuelta (p. ej. tras pedir cambios) cuenta solo sus propias pruebas', () => {
    let state = run(working(), activity(tool('Terminal', 'npm test', 'bien')), {
      type: 'realFinished',
      now: T0,
      taskId: 'T1',
      result: delivered,
    });
    expect(state.tasks[0]?.checks).toHaveLength(1);
    state = run(state, {
      type: 'requestChanges',
      now: T0,
      taskId: 'T1',
      feedback: 'El saludo en mayúsculas.',
    });
    state = run(state, { type: 'tick', now: T0 + 1000 });
    expect(state.tasks[0]?.status).toBe('en_marcha');
    expect(state.tasks[0]?.checks).toEqual([]);
  });
});

describe('archivos con cambios sin aprobar', () => {
  it('siguen marcados al entregar y se sueltan al aprobar', () => {
    let state = run(working(), {
      type: 'realFinished',
      now: T0,
      taskId: 'T1',
      result: delivered,
    });
    expect(state.tasks[0]?.status).toBe('en_revision');
    expect(pendingFiles(state.tasks)).toEqual([{ taskId: 'T1', files: ['saludo.ts'] }]);
    state = run(state, { type: 'approve', now: T0, taskId: 'T1' });
    expect(pendingFiles(state.tasks)).toEqual([]);
  });

  it('se sueltan al descartar', () => {
    const state = run(
      working(),
      { type: 'realFinished', now: T0, taskId: 'T1', result: delivered },
      { type: 'discard', now: T0, taskId: 'T1' },
    );
    expect(pendingFiles(state.tasks)).toEqual([]);
  });
});
