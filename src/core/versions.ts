import type { Agent, Task, ClassroomState } from './types';
import { taskDoer } from './engine';
import { t } from '../i18n';
type Origin = {
  taskId: string | null;
  branch: string | null;
  owner: string | null;
  status: string;
};
export interface FileRow {
  origins: Origin[];
  path: string;
  /** Alumno con cambios sin aprobar en él: trabajando o ya entregados. */
  touchingAgent: Agent | undefined;
  /** Tarea de esos cambios y si ya la entregó (sigue marcada hasta aprobar o descartar). */
  touchingTask: { id: string; delivered: boolean } | null;
  /** Ya cambiado en una tarea entregada o terminada. */
  changed: boolean;
  /** Tarea real con sus cambios: en su carpeta (sin aprobar) o en su rama (aprobada). */
  taskId: string | null;
  branch: string | null;
  /** «Mapache · T3»: quién lo cambió en esa tarea. */
  owner: string | null;
  /** Con cambios sin confirmar en tu copia de trabajo. */
  modified: boolean;
}

/**
 * Los archivos reales del repositorio con las marcas de las tareas y de tu
 * copia de trabajo. Con un alumno elegido, solo los que ha tocado él. Los
 * archivos nuevos de una tarea sin aprobar también salen, aunque aún no
 * estén en tu copia.
 */
export function mergeRepoFiles(
  repo: { files: string[]; changed: string[] },
  taskFiles: FileRow[],
  onlyTasks: boolean,
): FileRow[] {
  const modified = new Set(repo.changed);
  const inRepo = new Set(repo.files);
  const withMark = (row: FileRow) => ({
    ...row,
    origins: inRepo.has(row.path)
      ? [...row.origins, { taskId: null, branch: null, owner: null, status: '' }]
      : row.origins,
    modified: modified.has(row.path),
  });
  if (onlyTasks) {
    return taskFiles
      .filter((row) => inRepo.has(row.path) || row.changed || row.taskId)
      .map(withMark);
  }
  const marks = new Map(taskFiles.map((row) => [row.path, row]));
  const rows = repo.files.map((path) =>
    withMark(
      marks.get(path) ?? {
        path,
        origins: [],
        touchingAgent: undefined,
        touchingTask: null,
        changed: false,
        taskId: null,
        branch: null,
        owner: null,
        modified: false,
      },
    ),
  );
  const extra = taskFiles.filter((row) => row.taskId && !inRepo.has(row.path)).map(withMark);
  return [...rows, ...extra].sort((a, b) => a.path.localeCompare(b.path));
}

/** Los archivos que aparecen en estas tareas, sin repetir y ordenados. */
export function projectFiles(state: ClassroomState, tasks: Task[]): FileRow[] {
  const rows = new Map<string, FileRow>();
  for (const task of tasks) {
    if (task.discarded) continue;
    const agent = state.agents.find((a) => a.id === task.agentId);
    // Una tarea sin aprobar tiene su carpeta: ahí están sus cambios de verdad.
    const ownFolder = task.status === 'en_marcha' || task.status === 'en_revision';
    // Aprobada: la carpeta ya no está, pero sus cambios siguen en su rama hasta que la fusiones.
    const ownBranch = task.status === 'terminada' && task.branch !== null;
    const paths = new Set([...task.files, ...task.changes.map((c) => c.path)]);
    for (const path of paths) {
      const row: FileRow = rows.get(path) ?? {
        path,
        origins: [],
        touchingAgent: undefined,
        touchingTask: null,
        changed: false,
        taskId: null,
        branch: null,
        owner: null,
        modified: false,
      };
      if (ownFolder || (ownBranch && task.changes.some((c) => c.path === path))) {
        const owner = [taskDoer(state, task)?.name, task.id].filter(Boolean).join(' · ');
        const origin = {
          taskId: task.id,
          branch: task.branch,
          owner,
          status: t.labels.taskStatus[task.status],
        };
        row.origins.push(origin);
        if (!row.taskId || task.status === 'en_marcha' || (!row.touchingTask && ownFolder)) {
          Object.assign(row, origin, {
            touchingAgent: ownFolder ? agent : undefined,
            touchingTask: ownFolder
              ? { id: task.id, delivered: task.status === 'en_revision' }
              : null,
            changed: !ownFolder,
          });
        }
      }
      rows.set(path, row);
    }
  }
  return [...rows.values()].sort((a, b) => a.path.localeCompare(b.path));
}
