import { activityWarning } from './delivery';
import { it, expect } from 'vitest';
import { createClassroom } from './classroom';
import { reducer } from './engine';
import { canWait, periodRows, completionPeriod } from './coordination';
import { projectFiles, mergeRepoFiles } from './versions';
import { ClassroomStateSchema } from './types';
function sample() {
  let state = createClassroom();
  for (const title of ['One', 'Two', 'Three'])
    state = reducer(state, {
      type: 'createTask',
      now: 1,
      input: {
        title,
        providerId: 'codex',
        assignedAgentId: null,
        dependsOn: [],
        zone: 'ui',
        start: 'idea',
        scheduledAt: null,
      },
    });
  return state;
}
it('preserves both origins regardless of task order', () => {
  const state = sample();
  const [a, b] = state.tasks;
  if (!a || !b) throw Error();
  Object.assign(a, {
    files: ['login.ts'],
    branch: 'tarea/t1-one',
    agentId: 'codex-1',
    status: 'en_marcha',
  });
  Object.assign(b, {
    files: ['login.ts'],
    branch: 'tarea/t2-two',
    agentId: 'codex-2',
    status: 'en_revision',
  });
  for (const order of [
    [a, b],
    [b, a],
  ]) {
    const row = mergeRepoFiles(
      { files: ['login.ts'], changed: [] },
      projectFiles(state, order),
      false,
    )[0];
    expect(row?.taskId).toBe(row?.touchingTask?.id);
    expect(row?.origins.map((x) => x.taskId).sort()).toEqual(['T1', 'T2', null]);
  }
});
it('priority never bypasses dependencies, rejects cycles and trashed dependencies', () => {
  const state = sample(),
    [a, b, c] = state.tasks;
  if (!a || !b || !c) throw Error();
  a.dependsOn = [b.id];
  b.dependsOn = [c.id];
  expect(canWait(state, c, a.id)).toBe(false);
  expect(canWait(state, c, 'T4')).toBe(false);
  a.status = b.status = c.status = 'lista';
  const next = reducer(state, { type: 'priority', value: 100, now: 2, taskId: a.id });
  expect(next.tasks.map((x) => x.status)).toEqual(['bloqueada', 'bloqueada', 'en_marcha']);
  a.discarded = true;
  expect(canWait(state, b, a.id)).toBe(false);
});
it('old usage stays undated and repeated measurement ids count once', () => {
  const state = sample();
  const now = Date.now(),
    usage = { inputTokens: 10, cachedTokens: 8, outputTokens: 2, costUsd: null };
  const first = state.tasks[0];
  if (!first) throw Error();
  first.usage = usage;
  const action = { type: 'teacherUsage' as const, id: 'turn', agent: 'teacher', now, usage };
  const next = reducer(reducer(ClassroomStateSchema.parse(state), action), action);
  expect(periodRows(next, completionPeriod(now, false))).toHaveLength(1);
  expect(periodRows(next, completionPeriod(now, true))[0]?.usage).toEqual(usage);
  expect(periodRows(next, now + 1)).toHaveLength(0);
});

it('thirty events yield a phase, inactivity ignores permissions, long checks and pauses', () => {
  let state = sample();
  const task = state.tasks[0];
  if (!task) throw Error();
  Object.assign(task, { status: 'en_marcha', startedAt: 1, agentId: 'codex-1' });
  for (let now = 1; now <= 30; now++)
    state = reducer(state, {
      type: 'realActivity',
      taskId: task.id,
      now,
      event: { kind: 'herramienta', tool: 'Editar', target: 'login.ts', detail: 'cambiado' },
    });
  const active = ClassroomStateSchema.parse(JSON.parse(JSON.stringify(state))).tasks[0];
  if (!active) throw Error();
  expect(active.progress).toBe(0);
  expect(active.lastActivityAt).toBe(30);
  expect(active.files).toEqual(['login.ts']);
  expect(activityWarning(active, 1000000, false)).toBe('inactive');
  expect(activityWarning(active, 1000000, true)).toBeNull();
  active.phase = 'comprobando';
  expect(activityWarning(active, 1000000, false)).toBeNull();
  active.consecutiveFailures = 3;
  expect(activityWarning(active, 1000000, false)).toBe('failures');
  Object.assign(active, { permission: { state: 'pendiente' } });
  expect(activityWarning(active, 9000000, false)).toBeNull();
});

it('splits resumed turns at local midnight and deduplicates per task, leaving cache and cost separate', () => {
  const state = sample();
  const now = new Date(2026, 11, 18, 0, 3).getTime();
  const usage = { inputTokens: 17, outputTokens: 4, cachedTokens: 80, costUsd: null };
  const turn = { id: '1:0', agent: 'codex-1', at: now, usage };
  for (const task of state.tasks.slice(0, 2))
    task.measurements = [turn, turn, { ...turn, id: '1:1', at: now - 600000 }];
  const today = periodRows(state, completionPeriod(now, false));
  expect(today).toHaveLength(2);
  expect(periodRows(state, completionPeriod(now, true))).toHaveLength(4);
  expect(today.reduce((n, x) => n + x.usage.inputTokens + x.usage.outputTokens, 0)).toBe(42);
  expect(today[0]?.usage.costUsd).toBeNull();
});

it('keeps new files and approved teacher versions separate, excluding discarded changes', () => {
  const state = sample();
  const [author, teacher, trash] = state.tasks;
  if (!author || !teacher || !trash) throw Error();
  Object.assign(author, { status: 'en_revision', files: ['new.ts'], agentId: 'codex-1' });
  Object.assign(teacher, {
    status: 'terminada',
    teacher: { name: 'Búho', animal: 'buho', model: 'test', effort: 'media' },
    branch: 'tarea/t2-old',
    changes: [{ path: 'removed.ts', added: 0, removed: 1 }],
  });
  Object.assign(trash, { status: 'idea', discarded: true, files: ['new.ts'] });
  const rows = mergeRepoFiles({ files: [], changed: [] }, projectFiles(state, state.tasks), false);
  expect(rows.map((row) => row.origins.length)).toEqual([1, 1]);
  expect(rows[1]?.branch).toBe(teacher.branch);
  expect(rows[1]?.owner).toContain('T2');
});
