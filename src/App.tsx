import { useState, type CSSProperties } from 'react';
import styles from './App.module.css';
import { useClassroom } from './useClassroom';
import type { Teacher } from './useTeacher';
import { AgentList, type View } from './ui/AgentList';
import { TeacherChat } from './ui/TeacherChat';
import { StudentTranscript } from './ui/StudentTranscript';
import { Blackboard } from './ui/Blackboard';
import { ProjectPanel } from './ui/ProjectPanel';
import { TopBar } from './ui/TopBar';
import { StatusBar } from './ui/StatusBar';
import { Resizer, useColumnWidths } from './ui/Resizer';
import { agentLabel, lastModel, taskEffort } from './core/live';
import { fichaWho, hireableAnimals, teacherTitle, type Ficha } from './core/teacherBrain';

/**
 * Disposición al estilo de Orca y Hermes: barra de arriba con los mandos de la
 * clase, barra lateral con los agentes, el centro para la conversación (lo
 * principal), un panel estrecho del proyecto que se puede ocultar y una barra
 * de estado abajo. La pizarra ocupa todo el centro y pliega el panel.
 */
const BOARD_TITLES = {
  pizarra: { title: 'Pizarra', meta: 'Una sección por IA' },
  ideas: { title: 'Baúl de ideas', meta: 'Ideas de todas las IA, sin arrancar' },
  programadas: { title: 'Programadas', meta: 'Pasan solas a la pizarra a su hora' },
} as const;

export function App() {
  const classroom = useClassroom();
  const { state } = classroom;
  const [view, setView] = useState<View>('profesor');
  const [showPanel, setShowPanel] = useState(true);
  /** La revisión que hay que enseñar; cambia en cada clic aunque sea la misma tarea. */
  const [focus, setFocus] = useState<{ taskId: string; at: number } | null>(null);

  function openReview(taskId: string) {
    const task = state.tasks.find((t) => t.id === taskId);
    setView(task?.agentId ?? 'profesor');
    setShowPanel(true);
    setFocus({ taskId, at: Date.now() });
  }
  const { widths, resize } = useColumnWidths();

  // Si el alumno elegido desaparece (al reiniciar la demo), se vuelve al profesor.
  const student = state.agents.find((a) => a.id === view);
  const boardViews = ['pizarra', 'ideas', 'programadas'] as const;
  const boardView = boardViews.find((v) => v === view);
  const current: View = student || boardView ? view : 'profesor';
  const onBoard = boardView !== undefined;
  const panelVisible = showPanel && !onBoard;
  const provider = student && state.providers.find((p) => p.id === student.providerId);
  const studentTask = student && state.tasks.find((t) => t.id === student.currentTaskId);

  return (
    <div className={styles.app}>
      <TopBar classroom={classroom} />

      <div
        className={panelVisible ? styles.main : `${styles.main} ${styles.noPanel}`}
        style={
          {
            '--ancho-barra': `${widths.rail}px`,
            '--ancho-panel': `${widths.panel}px`,
          } as CSSProperties
        }
      >
        <aside className={styles.rail}>
          <AgentList
            state={state}
            view={current}
            onSelect={setView}
            real={classroom.real}
            teacher={classroom.teacher.config}
          />
        </aside>
        <Resizer side="rail" label="Ancho de la barra lateral" widths={widths} onResize={resize} />

        <main className={styles.pane}>
          <header className={styles.paneHead}>
            <h2 className={styles.paneTitle}>
              {student ? (
                <>
                  <span aria-hidden="true">{student.animal}</span> {student.name}
                </>
              ) : onBoard ? (
                BOARD_TITLES[boardView].title
              ) : classroom.teacher.mustHire ? (
                'Contratar profesor'
              ) : (
                teacherTitle(classroom.teacher.config)
              )}
            </h2>
            <span className={styles.paneMeta}>
              {student
                ? [
                    agentLabel(
                      student,
                      provider?.name,
                      classroom.real.clis,
                      studentTask?.model,
                      lastModel(state.tasks, student.id),
                      studentTask ? taskEffort(studentTask) : null,
                    ),
                    studentTask?.branch ?? 'sin rama',
                  ].join(' · ')
                : onBoard
                  ? BOARD_TITLES[boardView].meta
                  : teacherMeta(classroom.teacher)}
            </span>
            {!onBoard && (
              <button
                type="button"
                className={styles.panelToggle}
                aria-pressed={showPanel}
                aria-label={showPanel ? 'Ocultar proyecto' : 'Ver proyecto'}
                title={showPanel ? 'Ocultar proyecto' : 'Ver proyecto'}
                onClick={() => setShowPanel((v) => !v)}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <rect x="3" y="4" width="18" height="16" rx="2" />
                  <path d="M15 4v16" />
                </svg>
              </button>
            )}
          </header>

          <div className={styles.paneBody}>
            {student ? (
              <StudentTranscript
                state={state}
                agent={student}
                notes={classroom.studentNotes[student.id] ?? []}
                onSend={(text) => classroom.sendToStudent(student.id, text)}
                real={classroom.real}
                onSetReal={(isReal) => classroom.setAgentReal(student.id, isReal)}
                onAnswerPermission={classroom.answerPermission}
              />
            ) : onBoard ? (
              <Blackboard classroom={classroom} onReview={openReview} mode={boardView} />
            ) : (
              <TeacherChat
                chat={classroom.chat}
                draft={classroom.draft}
                onSend={classroom.sendToTeacher}
                {...(classroom.real.available
                  ? {
                      teacher: classroom.teacher,
                      codexModel: classroom.real.clis?.codex.model ?? null,
                      who: (ficha: Ficha) => fichaWho(state, ficha),
                      hireable: hireableAnimals(state),
                    }
                  : {})}
              />
            )}
          </div>
        </main>

        {panelVisible && (
          <Resizer
            side="panel"
            label="Ancho del panel del proyecto"
            widths={widths}
            onResize={resize}
          />
        )}
        {panelVisible && (
          <aside className={styles.panel}>
            <ProjectPanel
              state={state}
              selectedAgentId={student?.id ?? null}
              focus={focus}
              onApprove={classroom.approve}
              onAnswerPermission={classroom.answerPermission}
              real={classroom.real}
            />
          </aside>
        )}
      </div>

      <StatusBar state={state} paused={classroom.paused} clis={classroom.real.clis} />
    </div>
  );
}

/** Con qué piensa el profesor, o que es el simulado de la demo. */
function teacherMeta(teacher: Teacher): string {
  const { config } = teacher;
  if (teacher.mustHire) return 'Eres el director de la escuela';
  if (!config) return 'Orquestador (simulado)';
  const ai = config.provider === 'claude' ? 'Claude' : 'Codex';
  return `Orquestador · ${ai} · ${config.model} · esfuerzo ${config.effort}`;
}
