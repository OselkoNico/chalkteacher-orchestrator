import type { ClassroomState, Task } from './types';
export function canWait(state: ClassroomState, task: Task, id: string) {
  if (
    !['lista', 'bloqueada', 'idea', 'programada'].includes(task.status) ||
    task.discarded ||
    task.dependsOn.includes(id) ||
    task.dependsOn.length >= 10
  )
    return false;
  const byId = new Map(state.tasks.map((x) => [x.id, x]));
  const seen = new Set<string>();
  const pending = [id];
  while (pending.length) {
    const dep = byId.get(pending.pop() ?? '');
    if (!dep || dep.discarded || dep.id === task.id) return false;
    if (seen.has(dep.id)) continue;
    seen.add(dep.id);
    pending.push(...dep.dependsOn);
  }
  return true;
}
export function completionPeriod(now: number, weekly: boolean) {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  if (weekly) date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return +date;
}
export function periodRows(state: ClassroomState, from: number) {
  const seen = new Set<string>();
  return state.tasks
    .flatMap((x) =>
      (x.measurements ?? []).map((m) => ({
        ...m,
        task: x.id,
        provider: m.id.startsWith('review:') ? m.agent : x.providerId,
        who: m.id.startsWith('review:')
          ? ''
          : (x.teacher?.name ?? state.agents.find((a) => a.id === m.agent)?.name ?? ''),
      })),
    )
    .concat((state.teacherUsage ?? []).map((x) => ({ ...x, task: '', provider: '', who: '' })))
    .filter((x) => {
      const key = x.task + ':' + x.id;
      if (x.at < from || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}
