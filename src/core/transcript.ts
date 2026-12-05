import { touchedFiles } from './engine';
import type { ClassroomState, Task } from './types';

/**
 * La transcripción de un alumno: lo que va diciendo y las herramientas que usa,
 * como en la app de Claude o de Codex. En la maqueta se deduce del progreso de
 * sus tareas, así siempre cuadra con los archivos del panel del proyecto. Con
 * agentes reales llegará de su propia salida.
 */

export type TranscriptEntry =
  | { kind: 'mensaje'; key: string; text: string }
  | {
      kind: 'herramienta';
      key: string;
      tool: 'Leer' | 'Editar' | 'Terminal';
      target: string;
      detail: string;
    };

export function studentTranscript(state: ClassroomState, agentId: string): TranscriptEntry[] {
  return state.tasks.filter((task) => task.agentId === agentId).flatMap(taskTranscript);
}

function taskTranscript(task: Task): TranscriptEntry[] {
  const entries: TranscriptEntry[] = [
    {
      kind: 'mensaje',
      key: `${task.id}-inicio`,
      text: `Empiezo ${task.id} «${task.title}» en la rama ${task.branch ?? '—'}. Primero leo el código de la zona «${task.zone}».`,
    },
  ];
  for (const path of task.files) {
    entries.push({
      kind: 'herramienta',
      key: `${task.id}-leer-${path}`,
      tool: 'Leer',
      target: path,
      detail: `${lineCount(path)} líneas`,
    });
  }

  const edited = touchedFiles(task);
  if (edited.length > 0) {
    entries.push({
      kind: 'mensaje',
      key: `${task.id}-plan`,
      text: 'Ya sé qué cambiar. Voy archivo por archivo.',
    });
  }
  for (const path of edited) {
    const lines = lineCount(path);
    entries.push({
      kind: 'herramienta',
      key: `${task.id}-editar-${path}`,
      tool: 'Editar',
      target: path,
      detail: `+${(lines % 23) + 3} −${lines % 9}`,
    });
  }

  if (task.status === 'en_revision' || task.status === 'terminada') {
    entries.push(
      {
        kind: 'herramienta',
        key: `${task.id}-pruebas`,
        tool: 'Terminal',
        target: 'npm test',
        detail: 'todas las pruebas pasan',
      },
      {
        kind: 'mensaje',
        key: `${task.id}-fin`,
        text:
          task.status === 'terminada'
            ? `${task.id} aprobada. Listo para otra tarea.`
            : `He terminado ${task.id}. Lo dejo para que lo revises.`,
      },
    );
  }
  return entries;
}

/** Un número de líneas inventado pero estable para cada archivo. */
function lineCount(path: string): number {
  let hash = 0;
  for (const char of path) hash = (hash * 31 + char.charCodeAt(0)) % 997;
  return 40 + (hash % 260);
}

/**
 * Respuesta simulada de un alumno cuando le escribes en su sesión. Con agentes
 * reales, el mensaje se mandará a su sesión de Claude Code o Codex.
 */
export function answerStudent(state: ClassroomState, agentId: string, message: string): string {
  const agent = state.agents.find((a) => a.id === agentId);
  if (!agent) return 'Este alumno ya no está en el aula.';
  if (message.trim() === '') return '¿Me decías algo?';

  const task = state.tasks.find((t) => t.id === agent.currentTaskId);
  if (!task) {
    return 'Ahora estoy libre. Si es una tarea nueva, pídesela al profesor para que quede apuntada en la pizarra; si es sobre lo último que hice, dime qué cambio.';
  }
  const touched = touchedFiles(task);
  return [
    `Entendido, lo tengo en cuenta para ${task.id}.`,
    `Voy por el ${task.progress} % y he tocado ${touched.length > 0 ? touched.join(', ') : 'nada todavía'}.`,
  ].join(' ');
}
