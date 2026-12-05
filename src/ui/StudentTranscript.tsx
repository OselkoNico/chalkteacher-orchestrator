import { useEffect, useRef } from 'react';
import { studentTranscript } from '../core/transcript';
import type { Agent, ClassroomState } from '../core/types';
import type { StudentNote } from '../useClassroom';
import { Composer } from './Composer';
import styles from './StudentTranscript.module.css';

const TOOL_ICONS = { Leer: '📖', Editar: '✏️', Terminal: '⌨️' } as const;

interface Props {
  state: ClassroomState;
  agent: Agent;
  notes: StudentNote[];
  onSend: (text: string) => void;
}

/**
 * La sesión de un alumno, como la conversación de un agente en la app de
 * Claude o de Codex: lo que va haciendo en vivo y una caja para intervenir.
 */
export function StudentTranscript({ state, agent, notes, onSend }: Props) {
  const entries = studentTranscript(state, agent.id);
  const notesAt = (position: number) => notes.filter((n) => n.position === position);
  const task = state.tasks.find((t) => t.id === agent.currentTaskId);
  const listRef = useRef<HTMLOListElement>(null);

  // Sigue el final de la transcripción mientras el alumno trabaja.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [entries.length, notes.length]);

  return (
    <section className={styles.transcript} aria-label={`Lo que hace ${agent.name}`}>
      <ol ref={listRef} className={styles.entries} data-testid="transcripcion">
        {entries.length === 0 && (
          <li className={styles.empty}>
            {agent.name} todavía no ha hecho nada. Cuando el profesor le dé una tarea, aquí verás lo
            que va haciendo.
          </li>
        )}
        {entries.map((entry, index) => [
          ...notesAt(index).map((note) => (
            <NoteItems key={`nota-${note.id}`} note={note} agent={agent} />
          )),
          entry.kind === 'mensaje' ? (
            <li key={entry.key} className={styles.message}>
              <span className={styles.avatar} aria-hidden="true">
                {agent.animal}
              </span>
              <p>{entry.text}</p>
            </li>
          ) : (
            <li key={entry.key} className={styles.tool} data-tool={entry.tool}>
              <span aria-hidden="true">{TOOL_ICONS[entry.tool]}</span>
              <span className={styles.toolName}>{entry.tool}</span>
              <code className={styles.target}>{entry.target}</code>
              <span className={styles.detail}>{entry.detail}</span>
            </li>
          ),
        ])}
        {notes
          .filter((n) => n.position >= entries.length)
          .map((note) => (
            <NoteItems key={`nota-${note.id}`} note={note} agent={agent} />
          ))}
        {task && (
          <li className={styles.working} data-testid="trabajando">
            <span className={styles.pulse} style={{ background: agent.color }} aria-hidden="true" />
            Trabajando en {task.id}… {task.progress} %
          </li>
        )}
      </ol>
      <Composer
        label={`Mensaje para ${agent.name}`}
        placeholder={`Escribe a ${agent.name}… (las tareas nuevas, mejor al profesor)`}
        onSend={onSend}
      />
    </section>
  );
}

/** Tu mensaje y la respuesta del alumno, dentro de su transcripción. */
function NoteItems({ note, agent }: { note: StudentNote; agent: Agent }) {
  return (
    <>
      <li className={styles.mine} data-from="tu">
        <p>{note.text}</p>
      </li>
      <li className={styles.message}>
        <span className={styles.avatar} aria-hidden="true">
          {agent.animal}
        </span>
        <p>{note.reply}</p>
      </li>
    </>
  );
}
