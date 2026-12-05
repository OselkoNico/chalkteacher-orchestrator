import { useState } from 'react';
import styles from './App.module.css';
import { useClassroom } from './useClassroom';
import { AgentList, type View } from './ui/AgentList';
import { TeacherChat } from './ui/TeacherChat';
import { StudentTranscript } from './ui/StudentTranscript';
import { Blackboard } from './ui/Blackboard';
import { ProjectPanel } from './ui/ProjectPanel';

/**
 * Disposición al estilo de Orca y Hermes: barra lateral con los agentes, el
 * centro para la conversación (lo principal) y un panel estrecho del proyecto
 * que se puede ocultar.
 */
export function App() {
  const classroom = useClassroom();
  const { state } = classroom;
  const [view, setView] = useState<View>('profesor');
  const [showPanel, setShowPanel] = useState(true);

  // Si el alumno elegido desaparece (al reiniciar la demo), se vuelve al profesor.
  const student = state.agents.find((a) => a.id === view);
  const current: View = student || view === 'pizarra' ? view : 'profesor';
  const provider = student && state.providers.find((p) => p.id === student.providerId);
  const studentTask = student && state.tasks.find((t) => t.id === student.currentTaskId);

  return (
    <div className={styles.frame}>
      <div className={showPanel ? styles.board : `${styles.board} ${styles.noPanel}`}>
        <aside className={styles.sidebar}>
          <AgentList classroom={classroom} view={current} onSelect={setView} />
        </aside>

        <main className={styles.pane}>
          <header className={styles.paneHead}>
            <h2 className={styles.paneTitle}>
              {student ? (
                <>
                  <span aria-hidden="true">{student.animal}</span> {student.name}
                </>
              ) : current === 'pizarra' ? (
                'Pizarra'
              ) : (
                <>
                  <span aria-hidden="true">🦉</span> Profesor Búho
                </>
              )}
            </h2>
            <span className={styles.paneMeta}>
              {student
                ? [
                    provider?.name,
                    student.model,
                    `esfuerzo ${student.effort}`,
                    studentTask?.branch ?? 'sin rama',
                  ].join(' · ')
                : current === 'pizarra'
                  ? 'Una sección por IA'
                  : 'Orquestador (simulado)'}
            </span>
            <button
              type="button"
              className={styles.panelToggle}
              aria-pressed={showPanel}
              onClick={() => setShowPanel((v) => !v)}
            >
              {showPanel ? 'Ocultar proyecto' : 'Ver proyecto'}
            </button>
          </header>

          <div className={styles.paneBody}>
            {student ? (
              <StudentTranscript
                state={state}
                agent={student}
                notes={classroom.studentNotes[student.id] ?? []}
                onSend={(text) => classroom.sendToStudent(student.id, text)}
              />
            ) : current === 'pizarra' ? (
              <div className={styles.scroll}>
                <Blackboard classroom={classroom} />
              </div>
            ) : (
              <TeacherChat
                chat={classroom.chat}
                draft={classroom.draft}
                onSend={classroom.sendToTeacher}
              />
            )}
          </div>
        </main>

        {showPanel && (
          <aside className={styles.panel}>
            <ProjectPanel
              state={state}
              selectedAgentId={student?.id ?? null}
              onApprove={classroom.approve}
            />
          </aside>
        )}
      </div>
    </div>
  );
}
