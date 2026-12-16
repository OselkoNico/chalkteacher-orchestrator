import { useState, type CSSProperties } from 'react';
import { Avatar } from './ui/Avatar';
import styles from './App.module.css';
import { useClassroom } from './useClassroom';
import type { Teacher } from './useTeacher';
import { AgentList, type View } from './ui/AgentList';
import { TeacherChat } from './ui/TeacherChat';
import { TeacherSettings } from './ui/TeacherSettings';
import { StudentTranscript, studentWorker, teacherWorker } from './ui/StudentTranscript';
import { Blackboard } from './ui/Blackboard';
import { ProjectPanel } from './ui/ProjectPanel';
import { TopBar } from './ui/TopBar';
import { StatusBar } from './ui/StatusBar';
import { Resizer, useColumnWidths } from './ui/Resizer';
import { FileView, type OpenedFile } from './ui/FileView';
import { BrowserView, type BrowserTarget } from './ui/BrowserView';
import { StudentPicker } from './ui/StudentPicker';
import { SchoolSettings } from './ui/SchoolSettings';
import { EditorPicker } from './ui/EditorPicker';
import { desktopBridge } from './desktop';
import { agentLabel, lastModel, taskEffort } from './core/live';
import {
  fichaPlan,
  fichaWho,
  hireableAnimals,
  modelLabel,
  teacherTitle,
  type Ficha,
  type TeacherConfig,
} from './core/teacherBrain';
import { t } from './i18n';
import { MAX_TEACHERS, teacherCount } from './core/classrooms';
import { studentName } from './core/avatars';
import { teacherStatus, teacherTask } from './core/engine';

const s = t.app;

/**
 * Disposición: barra de arriba con los mandos de la
 * clase, barra lateral con los agentes, el centro para la conversación (lo
 * principal), un panel estrecho del proyecto que se puede ocultar y una barra
 * de estado abajo. La pizarra ocupa todo el centro y pliega el panel.
 */
const BOARD_TITLES = s.boards;

export function App() {
  // Sin la app de escritorio no hay CLI que lanzar ni repositorio que leer.
  if (!desktopBridge()) return <NoDesktop />;
  return <Classroom />;
}

/** Lo que se ve si abres la interfaz en un navegador, fuera de la app. */
function NoDesktop() {
  return (
    <main className={styles.noDesktop} data-testid="sin-escritorio">
      <h1>Chalkteacher</h1>
      <p>
        {s.noDesktop} <code>npm run app</code>.
      </p>
    </main>
  );
}

function Classroom() {
  const classroom = useClassroom();
  const { state } = classroom;
  const review = {
    addComment: classroom.addReviewComment,
    removeComment: classroom.removeReviewComment,
    restore: classroom.restoreCheckpoint,
  };
  const { limits } = classroom;
  const [view, setView] = useState<View>('profesor');
  /**
   * En la vista del profesor, su chat (lo principal) o lo que hace en vivo
   * cuando se pone él mismo con una tarea, como la sesión de un alumno.
   */
  const [teacherWork, setTeacherWork] = useState(false);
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

  /**
   * Un archivo abierto desde la pestaña Proyecto. Sin dividir, ocupa el centro
   * en lugar del alumno o del profesor; al elegir otro en la barra se esconde
   * (sin perder lo que llevas escrito) y vuelve con su botón en la cabecera.
   * Dividido, el chat a un lado y el archivo al otro.
   */
  const [file, setFile] = useState<OpenedFile | null>(null);
  /**
   * El navegador de la app va en el mismo sitio que el archivo: uno de los
   * dos delante (side) y, sin dividir, solo si lo has pedido (sideVisible).
   */
  const [browser, setBrowser] = useState<BrowserTarget | null>(null);
  const [side, setSide] = useState<'archivo' | 'navegador'>('archivo');
  const [sideVisible, setSideVisible] = useState(false);
  const [split, setSplit] = useState(readSplit);
  // Al cambiar de proyecto, el archivo del anterior se cierra.
  const [fileRepo, setFileRepo] = useState(classroom.real.repo);
  if (fileRepo !== classroom.real.repo) {
    setFileRepo(classroom.real.repo);
    setFile(null);
  }

  function select(next: View) {
    setView(next);
    // Al pulsar su recuadro se vuelve a su chat.
    setTeacherWork(false);
    if (!split) setSideVisible(false);
  }

  function openFile(opened: Omit<OpenedFile, 'at'>) {
    setFile({ ...opened, at: Date.now() });
    setSide('archivo');
    setSideVisible(true);
  }

  /** Abre el navegador (con una dirección, la carga; sin ella, vuelve a lo que había). */
  function openBrowser(url: string | null) {
    if (url !== null || browser === null) setBrowser({ url, at: Date.now() });
    setSide('navegador');
    setSideVisible(true);
  }

  function toggleSplit() {
    const next = !split;
    setSplit(next);
    setSideVisible(true);
    try {
      localStorage.setItem(SPLIT_KEY, next ? 'si' : 'no');
    } catch {
      // Sin almacenamiento, dura lo que la ventana.
    }
  }

  // Si el alumno elegido desaparece (al cambiar de proyecto), se vuelve al profesor.
  const student = state.agents.find((a) => a.id === view);
  const boardViews = ['pizarra', 'ideas', 'programadas'] as const;
  const boardView = boardViews.find((v) => v === view);
  const { teacher } = classroom;
  /** El despacho del director: abierto con la rueda, o solo si aún no hay profesor. */
  /** Contratando a otro profesor, que después irá a su propio proyecto. */
  const hiringNew = !teacher.mustHire && view === 'contratar' && teacher.config !== null;
  const settings = teacher.mustHire || hiringNew || (view === 'ajustes' && teacher.config !== null);
  const picking = !settings && view === 'alumnos';
  /** Los ajustes de la escuela: valen para todos los proyectos. */
  const school = !settings && view === 'escuela';
  const current: View = settings
    ? 'ajustes'
    : student || boardView || picking || school
      ? view
      : 'profesor';
  const onBoard = boardView !== undefined;
  // En los ajustes del profesor y al elegir alumnos el panel del proyecto no pinta nada: se pliega.
  const noPanelView = onBoard || settings || picking || school;
  const panelVisible = showPanel && !noPanelView;
  const provider = student && state.providers.find((p) => p.id === student.providerId);
  const studentTask = student && state.tasks.find((t) => t.id === student.currentTaskId);
  const showFile = file !== null && side === 'archivo' && !onBoard && (split || sideVisible);
  const showBrowser =
    browser !== null && side === 'navegador' && !onBoard && (split || sideVisible);
  const showSide = showFile || showBrowser;
  const showMain = !showSide || split;
  const fileChip = file !== null && !showFile && !onBoard;
  const browserChip = !showBrowser && !noPanelView;
  /** Las tareas que el profesor ha hecho él mismo: con alguna, se puede ver su trabajo. */
  const teacherView = current === 'profesor' && teacher.config !== null;
  const teacherHasWork = state.tasks.some((t) => t.teacher !== null);
  const workToggle = teacherView && teacherHasWork;
  const showTeacherWork = workToggle && teacherWork;
  const ownTask = teacherTask(state);
  const teacherBusy = teacherStatus(state);

  return (
    <div className={styles.app}>
      <TopBar
        classroom={classroom}
        schoolOpen={school}
        onSchool={() => select(school ? 'profesor' : 'escuela')}
      />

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
            onSelect={select}
            real={classroom.real}
            teacher={teacher.config}
            canConfigure={teacher.config !== null}
            vacant={teacher.mustHire}
            onTransfer={() => void classroom.transferTeacher()}
            onClone={classroom.cloneProject}
            transferError={classroom.transferError}
            classrooms={classroom.classrooms}
            onOpenClassroom={(path) => {
              setView('profesor');
              void classroom.openClassroom(path);
            }}
            onNewTeacher={() => setView('contratar')}
          />
        </aside>
        <Resizer side="rail" label={s.railWidth} widths={widths} onResize={resize} />

        <div className={showSide && split ? `${styles.center} ${styles.split}` : styles.center}>
          <main className={showMain ? styles.pane : `${styles.pane} ${styles.hiddenPane}`}>
            <header className={styles.paneHead}>
              <h2 className={styles.paneTitle}>
                {settings ? (
                  teacher.config ? (
                    s.teacherSettings(teacherTitle(teacher.config))
                  ) : (
                    s.hireTeacher
                  )
                ) : picking ? (
                  s.pickStudents
                ) : school ? (
                  s.schoolSettings
                ) : student ? (
                  <>
                    <Avatar animal={student.animal} size={28} /> {studentName(student)}
                  </>
                ) : onBoard ? (
                  BOARD_TITLES[boardView].title
                ) : (
                  teacherTitle(teacher.config)
                )}
              </h2>
              <span className={styles.paneMeta}>
                {settings
                  ? s.principal
                  : picking
                    ? s.pickStudentsMeta
                    : school
                      ? s.schoolMeta
                      : student
                        ? [
                            agentLabel(
                              student,
                              provider?.name,
                              classroom.real.clis,
                              studentTask?.model,
                              lastModel(state.tasks, student.id),
                              studentTask ? taskEffort(studentTask) : null,
                            ),
                            studentTask?.branch ?? s.noBranch,
                          ].join(' · ')
                        : onBoard
                          ? BOARD_TITLES[boardView].meta
                          : showTeacherWork
                            ? [
                                teacherMeta(teacher, classroom.real.repo),
                                ownTask?.branch ?? s.noBranch,
                              ].join(' · ')
                            : teacherMeta(teacher, classroom.real.repo)}
              </span>
              {workToggle && (
                <div className={styles.workToggle} role="group" aria-label={s.teacherViews}>
                  <button
                    type="button"
                    aria-pressed={!showTeacherWork}
                    onClick={() => setTeacherWork(false)}
                  >
                    {s.teacherChatTab}
                  </button>
                  <button
                    type="button"
                    aria-pressed={showTeacherWork}
                    title={s.teacherWorkHint}
                    onClick={() => setTeacherWork(true)}
                    data-testid="trabajo-profesor"
                  >
                    {teacherBusy && (
                      <i className={styles.workDot} data-status={teacherBusy} aria-hidden="true" />
                    )}
                    {s.teacherWorkTab}
                  </button>
                </div>
              )}
              {file && fileChip && (
                <button
                  type="button"
                  className={
                    workToggle ? `${styles.fileChip} ${styles.afterChip}` : styles.fileChip
                  }
                  onClick={() => {
                    setSide('archivo');
                    setSideVisible(true);
                  }}
                  title={s.backTo(file.path)}
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
                    <path d="M14 3v5h5" />
                  </svg>
                  {file.path.split('/').at(-1)}
                </button>
              )}
              {browserChip && (
                <button
                  type="button"
                  className={
                    fileChip || workToggle
                      ? `${styles.fileChip} ${styles.afterChip}`
                      : styles.fileChip
                  }
                  onClick={() => openBrowser(null)}
                  title={browser ? t.browser.backTo : t.browser.openHint}
                  data-testid="abrir-navegador"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="12" r="9" />
                    <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
                  </svg>
                  {t.browser.open}
                </button>
              )}
              {!noPanelView && (
                <button
                  type="button"
                  className={
                    fileChip || browserChip || workToggle
                      ? `${styles.panelToggle} ${styles.afterChip}`
                      : styles.panelToggle
                  }
                  aria-pressed={showPanel}
                  aria-label={showPanel ? s.hidePanel : s.showPanel}
                  title={showPanel ? s.hidePanel : s.showPanel}
                  onClick={() => setShowPanel((v) => !v)}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <rect x="3" y="4" width="18" height="16" rx="2" />
                    <path d="M15 4v16" />
                  </svg>
                </button>
              )}
              {((settings && teacher.config) || picking || school) && (
                <button
                  type="button"
                  className={styles.panelToggle}
                  aria-label={settings || school ? s.closeSettings : s.closePicker}
                  title={s.close}
                  onClick={() => setView('profesor')}
                  data-testid="cerrar-vista"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              )}
            </header>

            <div className={styles.paneBody}>
              {settings ? (
                <TeacherSettings
                  key={hiringNew ? 'contratar' : (teacher.config?.animal ?? 'nuevo')}
                  teacher={teacher}
                  hireable={hireableAnimals(
                    state,
                    hiringNew && teacher.config
                      ? [...teacher.taken, teacher.config.animal]
                      : teacher.taken,
                  )}
                  {...(hiringNew
                    ? {
                        onHireNew: (config: TeacherConfig) =>
                          void classroom.hireTeacher(config).then((done) => {
                            if (done) setView('profesor');
                          }),
                      }
                    : {})}
                  project={projectName(classroom.real.repo)}
                  onClose={() => setView('profesor')}
                  full={teacherCount(classroom.classrooms) >= MAX_TEACHERS}
                  vacation={classroom.classrooms.find((c) => c.current)?.vacation ?? false}
                  onVacation={classroom.setVacation}
                  onRetire={() => {
                    setView('profesor');
                    void classroom.retireTeacher();
                  }}
                />
              ) : school ? (
                <SchoolSettings
                  state={state}
                  limits={limits}
                  clis={classroom.real.clis}
                  editors={classroom.real.editors}
                  onChooseEditor={(app) => void classroom.real.chooseEditor(app)}
                  levels={classroom.real.levels}
                  onChangeLevels={classroom.real.saveLevels}
                  onCliUpdated={classroom.real.refreshClis}
                  models={teacher.models}
                />
              ) : picking ? (
                <StudentPicker state={state} onChange={classroom.setStudentOrder} />
              ) : student ? (
                <StudentTranscript
                  state={state}
                  agent={studentWorker(student)}
                  real={classroom.real}
                  onAnswerPermission={classroom.answerPermission}
                  onResume={classroom.resumeInterrupted}
                  onAbandon={classroom.abandonInterrupted}
                />
              ) : onBoard ? (
                <Blackboard classroom={classroom} onReview={openReview} mode={boardView} />
              ) : (
                <>
                  {showTeacherWork && teacher.config && (
                    <StudentTranscript
                      state={state}
                      agent={teacherWorker(state, teacher.config, teacherTitle(teacher.config))}
                      real={classroom.real}
                      onAnswerPermission={classroom.answerPermission}
                      onResume={classroom.resumeInterrupted}
                      onAbandon={classroom.abandonInterrupted}
                    />
                  )}
                  {/* Escondido, no desmontado: lo que llevas escrito sigue ahí al volver. */}
                  <div className={showTeacherWork ? styles.hiddenPane : styles.contents}>
                    <TeacherChat
                      chat={classroom.chat}
                      history={classroom.history}
                      onSend={classroom.sendToTeacher}
                      notices={{
                        state,
                        onAnswerPermission: classroom.answerPermission,
                        // Desde el chat se abre Revisar a la derecha sin dejar al profesor.
                        onReview: (taskId: string) => {
                          setShowPanel(true);
                          setFocus({ taskId, at: Date.now() });
                        },
                        onRetry: classroom.activateIdea,
                        onDiscard: classroom.discard,
                        onResume: classroom.resumeInterrupted,
                        onAbandon: classroom.abandonInterrupted,
                        onAskTeacher:
                          teacher.available && teacher.config
                            ? (taskId: string) => classroom.sendToTeacher(s.askTeacher(taskId))
                            : undefined,
                      }}
                      teacher={teacher}
                      who={(ficha: Ficha) => fichaWho(state, ficha)}
                      plan={(ficha: Ficha) =>
                        fichaPlan(
                          state,
                          ficha,
                          classroom.real.levels,
                          (id) => classroom.real.clis?.[id].model ?? null,
                        )
                      }
                    />
                  </div>
                </>
              )}
            </div>
          </main>
          {file && (
            <div className={showFile ? styles.filePane : `${styles.filePane} ${styles.hiddenPane}`}>
              <FileView
                file={file}
                real={classroom.real}
                split={split}
                onToggleSplit={toggleSplit}
                onClose={() => {
                  setFile(null);
                  if (browser) setSide('navegador');
                }}
              />
            </div>
          )}
          {browser && (
            <div
              className={showBrowser ? styles.filePane : `${styles.filePane} ${styles.hiddenPane}`}
            >
              <BrowserView
                target={browser}
                // Un aviso a pantalla completa quedaría debajo de la página: se esconde mientras.
                visible={showBrowser && classroom.real.editorAsk === null}
                split={split}
                onToggleSplit={toggleSplit}
                onClose={() => {
                  setBrowser(null);
                  if (file) setSide('archivo');
                }}
                busy={teacher.thinking}
                onAsk={
                  teacher.available && teacher.config && !teacher.thinking
                    ? (text: string) => {
                        classroom.sendToTeacher(text);
                        // Para ver cómo lo prepara el profesor.
                        setView('profesor');
                        if (!split) setSideVisible(false);
                      }
                    : null
                }
              />
            </div>
          )}
        </div>

        {panelVisible && (
          <Resizer side="panel" label={s.panelWidth} widths={widths} onResize={resize} />
        )}
        {panelVisible && (
          <aside className={styles.panel}>
            <ProjectPanel
              state={state}
              selectedAgentId={student?.id ?? null}
              focus={focus}
              onApprove={classroom.approve}
              onAnswerPermission={classroom.answerPermission}
              onRequestChanges={classroom.requestChanges}
              onDiscard={classroom.discard}
              review={review}
              policy={classroom.policy}
              real={classroom.real}
              onOpenFile={openFile}
              onBrowse={(url: string) => openBrowser(url)}
              openPath={showFile ? file : null}
            />
          </aside>
        )}
      </div>

      <StatusBar state={state} paused={classroom.paused} limits={limits} />
      {classroom.real.editorAsk && (
        <EditorPicker
          editors={classroom.real.editorAsk.editors}
          path={classroom.real.editorAsk.path}
          onChoose={(app) => void classroom.real.chooseEditor(app)}
        />
      )}
    </div>
  );
}

const SPLIT_KEY = 'chalk:dividir';

/** Si la última vez dejaste la columna central dividida. */
function readSplit(): boolean {
  try {
    return localStorage.getItem(SPLIT_KEY) === 'si';
  } catch {
    return false;
  }
}

/** Con qué piensa el profesor, o qué falta para que lo haya. */
function teacherMeta(teacher: Teacher, repo: string | null): string {
  const { config } = teacher;
  if (!repo) return s.chooseProject;
  if (!config) return s.notHired;
  const ai = config.provider === 'claude' ? 'Claude Code' : 'Codex';
  const model = teacher.models[config.provider].find((m) => m.value === config.model);
  const effort = t.labels.efforts[config.effort];
  return s.teacherMeta(ai, model ? modelLabel(model) : config.model, effort);
}

/** «chalkteacher-orchestrator» de su ruta completa. */
function projectName(repo: string | null): string {
  return repo?.split('/').filter(Boolean).at(-1) ?? s.thisProject;
}
