import { useState } from 'react';
import styles from './App.module.css';
import { useClassroom } from './useClassroom';
import { Teacher } from './ui/Teacher';
import { StudentGrid } from './ui/StudentGrid';
import { ActionLog } from './ui/ActionLog';
import { Blackboard } from './ui/Blackboard';

type Tab = 'aula' | 'pizarra';

export function App() {
  const classroom = useClassroom();
  const [tab, setTab] = useState<Tab>('aula');

  return (
    <div className={styles.frame}>
      <div className={styles.board}>
        {/* El profesor va siempre arriba, en cualquier pestaña. */}
        <Teacher classroom={classroom} />

        <nav className={styles.tabs} aria-label="Secciones">
          <button
            type="button"
            className={tab === 'aula' ? styles.activeTab : undefined}
            aria-pressed={tab === 'aula'}
            onClick={() => setTab('aula')}
          >
            Aula
          </button>
          <button
            type="button"
            className={tab === 'pizarra' ? styles.activeTab : undefined}
            aria-pressed={tab === 'pizarra'}
            onClick={() => setTab('pizarra')}
          >
            Pizarra
          </button>
        </nav>

        {tab === 'aula' ? (
          <div className={styles.classroom}>
            <StudentGrid state={classroom.state} />
            <ActionLog log={classroom.state.log} />
          </div>
        ) : (
          <Blackboard classroom={classroom} />
        )}
      </div>
      <div className={styles.chalkTray} aria-hidden="true" />
    </div>
  );
}
