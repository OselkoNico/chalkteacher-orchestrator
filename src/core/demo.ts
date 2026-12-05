import { reducer } from './engine';
import type { ClassroomState, NewTaskInput } from './types';

/**
 * El aula de ejemplo: dos IAs, tres alumnos falsos y unas cuantas tareas que
 * enseñan los casos importantes (paralelo, dependencia, idea y programada).
 */
export function createEmptyClassroom(): ClassroomState {
  return {
    providers: [
      { id: 'claude', name: 'Claude', color: '#f0a07a' },
      { id: 'codex', name: 'Codex', color: '#8fd3b6' },
    ],
    agents: [
      {
        id: 'claude-1',
        name: 'Zorro',
        animal: '🦊',
        color: '#f0a07a',
        providerId: 'claude',
        model: 'Opus (simulado)',
        effort: 'alta',
        speed: 12,
        currentTaskId: null,
        wakeCount: 0,
      },
      {
        id: 'codex-1',
        name: 'Tortuga',
        animal: '🐢',
        color: '#8fd3b6',
        providerId: 'codex',
        model: 'Codex (simulado)',
        effort: 'media',
        speed: 10,
        currentTaskId: null,
        wakeCount: 0,
      },
      {
        id: 'codex-2',
        name: 'Pingüino',
        animal: '🐧',
        color: '#9cc5f0',
        providerId: 'codex',
        model: 'Codex (simulado)',
        effort: 'baja',
        speed: 20,
        currentTaskId: null,
        wakeCount: 0,
      },
    ],
    tasks: [],
    log: [],
    nextTaskNumber: 1,
    nextLogId: 1,
  };
}

export function createDemoClassroom(now: number): ClassroomState {
  const tasks: NewTaskInput[] = [
    {
      title: 'Texto de portada del porfolio',
      providerId: 'codex',
      assignedAgentId: 'codex-1',
      dependsOn: [],
      zone: 'portada',
      files: ['src/portada/Hero.tsx', 'src/portada/textos.ts', 'src/portada/Hero.module.css'],
      start: 'ahora',
      scheduledAt: null,
    },
    {
      title: 'Ficha de Gestión de Pacientes',
      providerId: 'claude',
      assignedAgentId: null,
      dependsOn: [],
      zone: 'pacientes',
      files: [
        'src/pacientes/FichaPaciente.tsx',
        'src/pacientes/pacientes.ts',
        'src/pacientes/pacientes.test.ts',
      ],
      start: 'ahora',
      scheduledAt: null,
    },
    {
      title: 'Revisar el cambio de la portada',
      providerId: 'claude',
      assignedAgentId: null,
      dependsOn: ['T1'],
      zone: 'portada',
      files: ['src/portada/Hero.tsx', 'src/portada/textos.ts'],
      start: 'ahora',
      scheduledAt: null,
    },
    {
      title: 'Modo oscuro para la pizarra',
      providerId: 'codex',
      assignedAgentId: null,
      dependsOn: [],
      zone: 'estilos',
      files: ['src/estilos/tema.css'],
      start: 'idea',
      scheduledAt: null,
    },
    {
      title: 'Actualizar dependencias',
      providerId: 'codex',
      assignedAgentId: null,
      dependsOn: [],
      zone: 'dependencias',
      files: ['package.json', 'package-lock.json'],
      start: 'programada',
      scheduledAt: now + 20_000,
    },
  ];

  return tasks.reduce(
    (state, input) => reducer(state, { type: 'createTask', now, input }),
    createEmptyClassroom(),
  );
}
