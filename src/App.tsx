import { useCallback, useRef, useEffect, useState, type CSSProperties } from 'react';
import { GithubPicker } from './ui/GithubPicker';
import { Trash } from './ui/Trash';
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
import { applyAppearance } from './ui/Preferences';
import { Palette } from './ui/Palette';
import { TopBar } from './ui/TopBar';
import { StatusBar } from './ui/StatusBar';
import { Resizer, useColumnWidths } from './ui/Resizer';
import { FileView, type OpenedFile } from './ui/FileView';
import { BrowserView, type BrowserTarget } from './ui/BrowserView';
import { StudentPicker } from './ui/StudentPicker';
import { SchoolSettings } from './ui/SchoolSettings';
import { EditorPicker } from './ui/EditorPicker';
import { desktopBridge } from './desktop';
import { agentLabel, lastModel, SIGN_IN_COMMAND, signedOutClis, taskEffort } from './core/live';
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
  useEffect(() => applyAppearance(classroom.real.repo ?? ''), [classroom.real.repo]);
  const [cloning, setCloning] = useState(false);
  const review = {
    opinion: classroom.secondOpinion,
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
  const [viewport, setViewport] = useState(window.innerWidth);
  useEffect(() => {
    const update = () =>
      setViewport(window.innerWidth / Number(document.documentElement.style.zoom || 1));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(document.documentElement);
    window.addEventListener('scaleChange', update);
    window.addEventListener('resize', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('scaleChange', update);
      window.removeEventListener('resize', update);
    };
  }, []);
  const [compactOpen, setCompactOpen] = useState(false);
  const [left, setLeft] = useState(true);
  const [widePanel, setWidePanel] = useState(true);
  const compact = viewport < 1200;
  const showPanel = compact ? compactOpen : widePanel;
  const setShowPanel = compact ? setCompactOpen : setWidePanel;
  /** La revisión que hay que enseñar; cambia en cada clic aunque sea la misma tarea. */
  const [focus, setFocus] = useState<{ taskId: string; at: number } | null>(null);

  const [expanded, setExpanded] = useState<string | null>(null);
  const reviewing = state.tasks.some((x) => x.id === expanded && x.status === 'en_revision');
  if (expanded && !reviewing) setExpanded(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!reviewing) return;
    const close = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !e.defaultPrevented &&
        !e.isComposing &&
        !document.querySelector('dialog[open]') &&
        !(
          e.target instanceof Element && e.target.closest('textarea,input,select,.xterm,.cm-editor')
        )
      ) {
        setExpanded(null);
      }
    };
    window.addEventListener('keydown', close);
    document.querySelector<HTMLElement>('[data-reviewing] > div:first-child button')?.focus();
    return () => {
      window.removeEventListener('keydown', close);
      returnFocus.current?.focus();
    };
  }, [reviewing]);
  function openReview(taskId: string) {
    if (!reviewing && document.activeElement instanceof HTMLElement)
      returnFocus.current = document.activeElement;
    setExpanded(taskId);
    setFocus({ taskId, at: Date.now() });
  }
  const { widths: preferred, resize } = useColumnWidths();

  /**
   * Un archivo abierto desde la pestaña Proyecto. Sin dividir, ocupa el centro
   * en lugar del alumno o del profesor; al elegir otro en la barra se esconde
   * (sin perder lo que llevas escrito) y vuelve con su botón en la cabecera.
   * Dividido, el chat a un lado y el archivo al otro.
   */
  const [attachment, attach] = useState('');
  const [unsaved, record] = useState<Set<number>>(() => new Set());
  const dirtyChanged = useCallback(
    (at: number, dirty: boolean) =>
      record((old) => {
        if (old.has(at) === dirty) return old;
        const updated = new Set(old);
        if (dirty) updated.add(at);
        else updated.delete(at);
        return updated;
      }),
    [],
  );
  const [tabs, setTabs] = useState<OpenedFile[]>([]);
  const [file, setFile] = useState<OpenedFile | null>(null);
  /**
   * El navegador de la app va en el mismo sitio que el archivo: uno de los
   * dos delante (side) y, sin dividir, solo si lo has pedido (sideVisible).
   */
  const [browser, setBrowser] = useState<BrowserTarget | null>(null);
  const [side, setSide] = useState<'archivo' | 'navegador'>('archivo');
  const [sideVisible, setSideVisible] = useState(false);
  const [wantSplit, setSplit] = useState(readSplit);
  const split = wantSplit && viewport >= 950;

  // Al cambiar de proyecto, el archivo del anterior se cierra.
  const [fileRepo, setFileRepo] = useState(classroom.real.repo);
  if (fileRepo !== classroom.real.repo) {
    attach('');
    setTabs([]);
    record(new Set());
    setExpanded(null);
    setFocus(null);
    setFileRepo(classroom.real.repo);
    setFile(null);
  }

  function select(next: View) {
    setExpanded(null);
    setCompactOpen(false);
    setView(next);
    // Al pulsar su recuadro se vuelve a su chat.
    setTeacherWork(false);
    if (!split) setSideVisible(false);
  }

  function openFile(opened: Omit<OpenedFile, 'at'>) {
    if (noPanelView) select('profesor');
    setExpanded(null);
    setCompactOpen(false);
    const existing = tabs.find(
      (x) =>
        x.path === opened.path &&
        x.taskId === opened.taskId &&
        (x.branch ?? null) === (opened.branch ?? null),
    );
    const tab = existing ?? { ...opened, at: Date.now() };
    if (!existing) setTabs([...tabs, tab]);
    setFile(tab);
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
    const next = !wantSplit;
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
  const panelVisible = !!classroom.real.repo && showPanel && !noPanelView;
  const provider = student && state.providers.find((p) => p.id === student.providerId);
  const studentTask = student && state.tasks.find((t) => t.id === student.currentTaskId);
  const showFile = file !== null && side === 'archivo' && !noPanelView && (split || sideVisible);
  const showBrowser =
    browser !== null && side === 'navegador' && !noPanelView && (split || sideVisible);
  const showSide = showFile || showBrowser;
  const railVisible = left && !(split && showSide && viewport < 970);
  const rail = railVisible
    ? Math.min(
        preferred.rail,
        viewport < 1400 ? 264 : 480,
        viewport - (showSide && split ? 720 : 420),
      )
    : 0;
  const widths = {
    rail,
    panel: Math.min(
      preferred.panel,
      compact ? viewport - 90 : viewport - rail - (showSide && split ? 720 : 440),
    ),
  };
  const overlay = compact || widths.panel < 280;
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
  const paneMeta = settings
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
              ? [teacherMeta(teacher, classroom.real.repo), ownTask?.branch ?? s.noBranch].join(
                  ' · ',
                )
              : teacherMeta(teacher, classroom.real.repo);

  const signedOut = signedOutClis(classroom.real.clis);

  return (
    <div className={styles.app}>
      <TopBar
        classroom={classroom}
        schoolOpen={school}
        onSchool={() => select(school ? 'profesor' : 'escuela')}
      >
        <Palette
          key={classroom.real.repo}
          c={classroom}
          select={select}
          open={openFile}
          review={openReview}
          toggle={() => setLeft(!left)}
          panel={(id) => {
            select('profesor');
            setShowPanel(true);
            requestAnimationFrame(() => document.getElementById('pestana-' + id)?.click());
          }}
        />
      </TopBar>

      <div
        className={panelVisible && !overlay ? styles.main : `${styles.main} ${styles.noPanel}`}
        style={
          {
            '--ancho-barra': `${widths.rail}px`,
            '--ancho-panel': `${widths.panel}px`,
          } as CSSProperties
        }
      >
        <aside
          className={styles.rail}
          style={{ display: railVisible ? undefined : 'none', gridColumn: 1 }}
        >
          <Trash key={classroom.real.repo} classroom={classroom} />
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
        {railVisible && (
          <Resizer side="rail" label={s.railWidth} widths={widths} onResize={resize} />
        )}

        <div
          style={{ gridColumn: 3 }}
          className={showSide && split ? `${styles.center} ${styles.split}` : styles.center}
        >
          <main className={showMain ? styles.pane : `${styles.pane} ${styles.hiddenPane}`}>
            <header className={styles.paneHead}>
              <button
                aria-label={t.focusMode}
                title={t.focusMode}
                aria-pressed={!left}
                onClick={() => {
                  setLeft(!left);
                  setShowPanel(!left);
                }}
              >
                ☰
              </button>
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
              <span className={styles.paneMeta}>{paneMeta}</span>
              {!onBoard && !settings && !school && !picking && paneMeta && (
                <details className={styles.modelInfo}>
                  <summary aria-label={t.showModel} title={t.showModel}>
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 16 16"
                      stroke="currentColor"
                      fill="none"
                      strokeLinecap="round"
                      aria-hidden="true"
                    >
                      <path d="M4 6l4 4 4-4" />
                    </svg>
                  </summary>
                  <p>{paneMeta}</p>
                </details>
              )}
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
              {!classroom.real.repo && !school && !settings && current === 'profesor' ? (
                <section className={styles.welcome} data-testid="sin-profesor">
                  <Avatar animal="buho" size={76} />
                  <h2>
                    {teacherTitle(null)} · {s.chooseProject}
                  </h2>
                  <button onClick={() => void classroom.transferTeacher()}>{t.openLocal}</button>
                  {cloning ? (
                    <GithubPicker
                      onClone={classroom.cloneProject}
                      onClose={() => setCloning(false)}
                    />
                  ) : (
                    <button onClick={() => setCloning(true)}>{t.agentList.clone}</button>
                  )}
                  {(['claude', 'codex'] as const).map((id) => (
                    <p key={id}>
                      {id} · {classroom.real.clis?.[id].version ?? t.missingCli}
                      {signedOut.includes(id) && ` · ${t.signedOutCli(SIGN_IN_COMMAND[id])}`}
                    </p>
                  ))}
                  {classroom.classrooms
                    .filter((x) => !x.current)
                    .map((x) => (
                      <button key={x.path} onClick={() => void classroom.openClassroom(x.path)}>
                        {x.path}
                      </button>
                    ))}
                  {classroom.real.repoError && <p role="alert">{classroom.real.repoError}</p>}
                </section>
              ) : settings ? (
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
                  key={classroom.real.repo}
                  rooms={classroom.classrooms}
                  repo={classroom.real.repo ?? ''}
                  state={state}
                  limits={limits}
                  clis={classroom.real.clis}
                  editors={classroom.real.editors}
                  onChooseEditor={(app) => void classroom.real.chooseEditor(app)}
                  levels={classroom.real.levels}
                  onChangeLevels={classroom.real.saveLevels}
                  onRefreshClis={classroom.real.refreshClis}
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
                  {!showTeacherWork &&
                    state.tasks.length === 0 &&
                    teacher.config &&
                    classroom.real.repo && (
                      <FirstTask
                        key={classroom.real.repo}
                        repo={classroom.real.repo}
                        select={select}
                        permissions={() => {
                          setShowPanel(true);
                          requestAnimationFrame(() =>
                            document.getElementById('pestana-proyecto')?.click(),
                          );
                        }}
                      />
                    )}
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
                      key={classroom.real.repo}
                      attachment={attachment}
                      clearAttachment={() => attach('')}
                      chat={classroom.chat}
                      history={classroom.history}
                      onSend={classroom.sendToTeacher}
                      notices={{
                        state,
                        onAnswerPermission: classroom.answerPermission,
                        onReview: openReview,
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
          {tabs.length > 0 && (
            <div className={showFile ? styles.filePane : `${styles.filePane} ${styles.hiddenPane}`}>
              {tabs.length > 1 && (
                <div className="fileTabs">
                  {tabs.map((x) => (
                    <button
                      key={x.at}
                      aria-pressed={x === file}
                      title={[x.path, x.branch].filter(Boolean).join(' · ')}
                      onClick={() => setFile(x)}
                    >
                      {unsaved.has(x.at) && <span title={t.fileView.unsaved}>● </span>}
                      {x.taskId ?? t.localCopy} · {x.path.split('/').at(-1)}
                    </button>
                  ))}
                </div>
              )}
              {tabs.map((x) => (
                <div key={x.at} className={x === file ? styles.contents : styles.hiddenPane}>
                  <FileView
                    onAttach={(text) => {
                      attach(text);
                      select('profesor');
                    }}
                    onDirty={dirtyChanged}
                    file={x}
                    active={x === file}
                    real={classroom.real}
                    split={split}
                    onToggleSplit={toggleSplit}
                    onClose={() => {
                      const rest = tabs.filter((y) => y !== x);
                      dirtyChanged(x.at, false);
                      setTabs(rest);
                      setFile(rest.at(-1) ?? null);
                      setSideVisible(rest.length > 0);
                      if (!rest.length && browser) setSide('navegador');
                    }}
                  />
                </div>
              ))}
            </div>
          )}
          {browser && (
            <div
              className={showBrowser ? styles.filePane : `${styles.filePane} ${styles.hiddenPane}`}
            >
              <BrowserView
                target={browser}
                // Un aviso a pantalla completa quedaría debajo de la página: se esconde mientras.
                visible={!reviewing && showBrowser && classroom.real.editorAsk === null}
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

        {panelVisible && !overlay && (
          <Resizer side="panel" label={s.panelWidth} widths={widths} onResize={resize} />
        )}
        {
          <aside
            data-reviewing={reviewing || undefined}
            hidden={!panelVisible && !reviewing}
            className={reviewing ? styles.reviewDesk : overlay ? styles.drawer : styles.panel}
            style={overlay && !reviewing ? { width: Math.max(316, widths.panel) } : undefined}
          >
            {reviewing ? (
              <div>
                <button onClick={() => setExpanded(null)}>← {s.close}</button>
                <button
                  onClick={() => {
                    const pending = state.tasks.filter((x) => x.status === 'en_revision');
                    const next =
                      pending[(pending.findIndex((x) => x.id === expanded) + 1) % pending.length];
                    if (next) openReview(next.id);
                  }}
                >
                  {t.nextDelivery} →
                </button>
              </div>
            ) : (
              overlay && (
                <button aria-label={s.close} onClick={() => setShowPanel(false)}>
                  × {s.hidePanel}
                </button>
              )
            )}
            <ProjectPanel
              key={classroom.real.repo}
              state={state}
              onTask={(id) => {
                const task = state.tasks.find((x) => x.id === id);
                if (task?.status === 'en_revision') openReview(id);
                else select(task?.teacher ? 'profesor' : (task?.agentId ?? 'pizarra'));
              }}
              expanded={expanded}
              onExpand={openReview}
              selectedAgentId={reviewing ? null : (student?.id ?? null)}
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
        }
      </div>

      <StatusBar
        state={state}
        paused={classroom.paused}
        limits={limits}
        signedOut={signedOut}
        onSignedOut={() => {
          select('escuela');
          requestAnimationFrame(() => document.getElementById('ajuste-9')?.click());
        }}
      />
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

function FirstTask({
  repo,
  select,
  permissions,
}: {
  repo: string;
  select: (v: View) => void;
  permissions: () => void;
}) {
  const key = 'guide:' + repo;
  const [hidden, hide] = useState(() => !!localStorage.getItem(key));
  if (hidden) return null;
  return (
    <details className={styles.guide}>
      <summary>{t.introGuide}</summary>
      <p>{t.onboardHelp}</p>
      <button onClick={() => select('alumnos')}>{s.pickStudents}</button>
      <button onClick={permissions}>{t.permissionsNav}</button>
      <button onClick={() => select('ideas')}>{t.firstIdea}</button>
      <button
        onClick={() => {
          localStorage.setItem(key, '1');
          hide(true);
        }}
      >
        {t.dismissGuide}
      </button>
    </details>
  );
}
