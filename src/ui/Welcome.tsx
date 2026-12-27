import { useState } from 'react';
import type { ReactNode } from 'react';
import { projectName, type ClassroomInfo } from '../core/classrooms';
import { SIGN_IN_COMMAND, type CliStatus } from '../core/live';
import { animalName, type TeacherAnimal } from '../core/teacherBrain';
import { t } from '../i18n';
import { Avatar } from './Avatar';
import { GithubPicker } from './GithubPicker';
import styles from './Welcome.module.css';

const s = t.welcome;

const CLIS = [
  { id: 'claude', name: 'Claude Code' },
  { id: 'codex', name: 'Codex' },
] as const;

/** Con un CLI instalado basta, salvo que diga que no tiene la sesión iniciada. */
function anyReady(clis: CliStatus | null): boolean {
  return CLIS.some(({ id }) => clis?.[id].version && clis[id].signedIn !== false);
}

type StepState = 'hecho' | 'ahora' | 'luego';

/** Los tres pasos en una línea: acompañan también al contratar al profesor, que es el último. */
export function WelcomeSteps({ clis }: { clis: CliStatus | null }) {
  const states: StepState[] = [anyReady(clis) ? 'hecho' : 'luego', 'hecho', 'ahora'];
  return (
    <ol className={styles.track} aria-label={s.label} data-testid="pasos">
      {[s.checkClis, s.pickProject, s.hire].map((title, i) => (
        <li
          key={title}
          data-state={states[i]}
          aria-current={states[i] === 'ahora' ? 'step' : undefined}
        >
          <StepNumber n={i + 1} done={states[i] === 'hecho'} />
          {title}
        </li>
      ))}
    </ol>
  );
}

/**
 * La primera pantalla, sin proyecto todavía: comprobar los CLI, elegir proyecto
 * y contratar a su profesor (que sale al elegirlo). Ningún paso bloquea a otro:
 * solo dicen por dónde vas.
 */
export function Welcome({
  clis,
  known,
  onRefresh,
  onOpenLocal,
  onClone,
  rooms,
  onOpenRoom,
  error,
}: {
  clis: CliStatus | null;
  /** Ya se ha mirado qué CLI hay; hasta entonces no se dice que falten. */
  known: boolean;
  onRefresh: () => void;
  onOpenLocal: () => void;
  onClone: (source: string) => Promise<void>;
  /** Las aulas que ya tienes en otros proyectos. */
  rooms: readonly ClassroomInfo[];
  onOpenRoom: (path: string) => void;
  error: string | null;
}) {
  const [cloning, setCloning] = useState(false);
  const ready = anyReady(clis);

  return (
    <section className={styles.welcome} aria-label={s.label} data-testid="sin-profesor">
      <header className={styles.head}>
        <Avatar animal="buho" size={72} />
        <div>
          <h2>{s.title}</h2>
          <p>{s.lead}</p>
        </div>
      </header>

      <ol className={styles.steps}>
        <Step n={1} title={s.checkClis} state={ready ? 'hecho' : 'ahora'}>
          <ul className={styles.clis}>
            {CLIS.map(({ id, name }) => {
              const info = clis?.[id];
              const signedOut = !!info?.version && info.signedIn === false;
              const fine = !!info?.version && !signedOut;
              return (
                <li key={id} data-testid={`bienvenida-${id}`}>
                  <strong>{name}</strong>
                  <span className={styles.version}>{info?.version}</span>
                  <span className={fine ? styles.fine : known ? styles.warn : undefined}>
                    {!known ? (
                      s.checking
                    ) : fine ? (
                      `✓ ${info.signedIn ? s.ready : s.installed}`
                    ) : signedOut ? (
                      <>
                        {s.signedOut} <code>{SIGN_IN_COMMAND[id]}</code>
                      </>
                    ) : (
                      s.missing
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className={styles.note}>
            {ready || !known ? s.oneIsEnough : s.needOne}{' '}
            <button type="button" className={styles.link} onClick={onRefresh}>
              {s.checkAgain}
            </button>
          </p>
        </Step>

        <Step n={2} title={s.pickProject} state={ready ? 'ahora' : 'luego'}>
          <p className={styles.note}>{s.pickProjectNote}</p>
          {cloning ? (
            <GithubPicker onClone={onClone} onClose={() => setCloning(false)} />
          ) : (
            <div className={styles.actions}>
              <button type="button" className={styles.primary} onClick={onOpenLocal}>
                {t.openLocal}
              </button>
              <button type="button" onClick={() => setCloning(true)}>
                {t.agentList.clone}
              </button>
            </div>
          )}
          {error && (
            <p role="alert" className={styles.warn}>
              {error}
            </p>
          )}
          {rooms.length > 0 && (
            <div className={styles.rooms}>
              <h4>{s.yourRooms}</h4>
              {rooms.map((room) => (
                <button key={room.path} type="button" onClick={() => onOpenRoom(room.path)}>
                  <strong>{projectName(room.path)}</strong>
                  <span>{room.path}</span>
                </button>
              ))}
            </div>
          )}
        </Step>

        <Step n={3} title={s.hire} state="luego">
          <p className={styles.note}>{s.hireNote}</p>
          <div className={styles.candidates}>
            {(['buho', 'leon', 'lobo', 'elefante', 'pulpo'] satisfies TeacherAnimal[]).map((id) => (
              <span key={id} title={animalName(id)}>
                <Avatar animal={id} size={34} />
              </span>
            ))}
          </div>
        </Step>
      </ol>
    </section>
  );
}

function StepNumber({ n, done }: { n: number; done: boolean }) {
  return done ? (
    <span className={styles.number} role="img" aria-label={s.done}>
      ✓
    </span>
  ) : (
    <span className={styles.number} aria-hidden="true">
      {n}
    </span>
  );
}

function Step({
  n,
  title,
  state,
  children,
}: {
  n: number;
  title: string;
  state: StepState;
  children: ReactNode;
}) {
  return (
    <li
      className={styles.step}
      data-state={state}
      data-testid={`paso-${n}`}
      aria-current={state === 'ahora' ? 'step' : undefined}
    >
      <StepNumber n={n} done={state === 'hecho'} />
      <div className={styles.body}>
        <h3>{title}</h3>
        {children}
      </div>
    </li>
  );
}
