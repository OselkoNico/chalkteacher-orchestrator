import { useState } from 'react';
import styles from './App.module.css';
import { useClassroom } from './useClassroom';
import { AgentList } from './ui/AgentList';
import { TeacherChat } from './ui/TeacherChat';
import { Blackboard } from './ui/Blackboard';
import { ProjectPanel } from './ui/ProjectPanel';
import { NewTaskForm } from './ui/NewTaskForm';

type Tab = 'chat' | 'pizarra';

/**
 * Tres columnas: agentes a la izquierda (el profesor siempre el primero), el
 * chat con el profesor o la pizarra en el centro, y el proyecto a la derecha.
 */
export function App() {
  const classroom = useClassroom();
  const { state, paused, setPaused, reset } = classroom;
  const [tab, setTab] = useState<Tab>('chat');
  const [showForm, setShowForm] = useState(false);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const reviewCount = state.tasks.filter((t) => t.status === 'en_revision').length;

  return (
    <div className={styles.frame}>
      <div className={styles.board}>
        <header className={styles.topbar}>
          <h1 className={styles.brand}>Chalkteacher</h1>
          <nav className={styles.tabs} aria-label="Secciones">
            <button
              type="button"
              className={tab === 'chat' ? styles.activeTab : undefined}
              aria-pressed={tab === 'chat'}
              onClick={() => setTab('chat')}
            >
              Chat
            </button>
            <button
              type="button"
              className={tab === 'pizarra' ? styles.activeTab : undefined}
              aria-pressed={tab === 'pizarra'}
              onClick={() => setTab('pizarra')}
            >
              Pizarra
              {reviewCount > 0 && <span className={styles.badge}>{reviewCount}</span>}
            </button>
          </nav>
          <div className={styles.controls}>
            <button type="button" onClick={() => setShowForm((v) => !v)} aria-expanded={showForm}>
              {showForm ? 'Cerrar' : '+ Nueva tarea'}
            </button>
            <button type="button" onClick={() => setPaused(!paused)}>
              {paused ? '▶ Reanudar clase' : '⏸ Pausar clase'}
            </button>
            <button type="button" onClick={reset}>
              ↺ Reiniciar demo
            </button>
          </div>
        </header>

        {showForm && <NewTaskForm classroom={classroom} onDone={() => setShowForm(false)} />}

        <div className={styles.columns}>
          <div className={styles.left}>
            <AgentList
              state={state}
              selectedAgentId={selectedAgentId}
              onSelect={setSelectedAgentId}
            />
          </div>
          <main className={styles.center}>
            {tab === 'chat' ? (
              <TeacherChat chat={classroom.chat} onSend={classroom.sendToTeacher} />
            ) : (
              <Blackboard classroom={classroom} />
            )}
          </main>
          <div className={styles.right}>
            <ProjectPanel
              state={state}
              selectedAgentId={selectedAgentId}
              onApprove={classroom.approve}
            />
          </div>
        </div>
      </div>
      <div className={styles.chalkTray} aria-hidden="true" />
    </div>
  );
}
