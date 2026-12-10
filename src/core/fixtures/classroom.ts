import { createClassroom } from '../classroom';
import { reducer } from '../engine';
import type { RunResult } from '../live';
import type { ClassroomState, NewTaskInput } from '../types';

/**
 * Datos de prueba para los tests unitarios: nunca llegan a la app. Un aula con
 * cinco tareas que enseñan los casos importantes (dos en paralelo, una que
 * depende de otra, una idea y una programada) y una forma de que un alumno
 * entregue sin lanzar ningún CLI ni gastar tokens.
 */
export function sampleClassroom(now: number): ClassroomState {
  const tasks: NewTaskInput[] = [
    {
      title: 'Texto de portada del porfolio',
      description: 'Reescribir el titular y la entradilla de la portada.',
      providerId: 'codex',
      assignedAgentId: 'codex-1',
      dependsOn: [],
      zone: 'portada',
      start: 'ahora',
      scheduledAt: null,
    },
    {
      title: 'Ficha de Gestión de Pacientes',
      description: 'Pantalla con los datos de un paciente y su historial de citas, con pruebas.',
      providerId: 'claude',
      assignedAgentId: null,
      dependsOn: [],
      zone: 'pacientes',
      start: 'ahora',
      scheduledAt: null,
    },
    {
      title: 'Revisar el cambio de la portada',
      description: 'Leer el cambio de T1 y comprobar que los textos son claros.',
      providerId: 'claude',
      assignedAgentId: null,
      dependsOn: ['T1'],
      zone: 'portada',
      start: 'ahora',
      scheduledAt: null,
    },
    {
      title: 'Modo oscuro para la pizarra',
      description: 'Probar una variante más oscura del verde de la pizarra.',
      providerId: 'codex',
      assignedAgentId: null,
      dependsOn: [],
      zone: 'estilos',
      start: 'idea',
      scheduledAt: null,
    },
    {
      title: 'Actualizar dependencias',
      description: 'Subir las dependencias a la última versión estable.',
      providerId: 'codex',
      assignedAgentId: null,
      dependsOn: [],
      zone: 'dependencias',
      start: 'programada',
      scheduledAt: now + 20_000,
    },
  ];
  return tasks.reduce(
    (state, input) => reducer(state, { type: 'createTask', now, input }),
    createClassroom(),
  );
}

/** El CLI de un alumno termina su tarea con un archivo cambiado: pasa a revisión. */
export function deliver(
  state: ClassroomState,
  taskId: string,
  now: number,
  path = `src/${taskId.toLowerCase()}.ts`,
): ClassroomState {
  const result: RunResult = {
    ok: true,
    summary: `He terminado ${taskId}.`,
    error: null,
    usage: null,
    files: [{ path, added: 1, removed: 0 }],
    sessionId: `sesion-${taskId}`,
    permission: null,
  };
  return reducer(state, { type: 'realFinished', now, taskId, result });
}
