import type { ClassroomState } from './types';
import { DEFAULT_POLICY } from './policy';

/**
 * El aula con la que arranca la app la primera vez: las dos IAs con CLI
 * (Claude Code y Codex) y sus pupitres, sin tareas ni historial. Las tareas
 * llegan hablando con el profesor; los alumnos las hacen con su CLI de verdad.
 */
export function createClassroom(): ClassroomState {
  return {
    providers: [
      { id: 'claude', name: 'Claude', color: '#f0a07a' },
      { id: 'codex', name: 'Codex', color: '#8fd3b6' },
    ],
    agents: [
      {
        id: 'claude-1',
        name: 'Zorro',
        animal: 'zorro',
        color: '#f0a07a',
        providerId: 'claude',
        currentTaskId: null,
        wakeCount: 0,
      },
      {
        id: 'codex-1',
        name: 'Capibara',
        animal: 'capibara',
        color: '#8fd3b6',
        providerId: 'codex',
        currentTaskId: null,
        wakeCount: 0,
      },
      {
        id: 'codex-2',
        name: 'Mapache',
        animal: 'mapache',
        color: '#9cc5f0',
        providerId: 'codex',
        currentTaskId: null,
        wakeCount: 0,
      },
    ],
    tasks: [],
    log: [],
    nextTaskNumber: 1,
    nextLogId: 1,
    studentOrder: {},
    automations: [],
    nextAutomationNumber: 1,
    permissions: structuredClone(DEFAULT_POLICY),
  };
}
