import { useEffect, useRef, useState } from 'react';
import { AgentTerminal } from './AgentTerminal';
import { Avatar } from './Avatar';
import { agentLabel, agentModel, isRealProvider, lastModel, taskEffort } from '../core/live';
import { Markdown } from './Markdown';
import { InterruptedBox } from './InterruptedBox';
import { PermissionBox } from './PermissionBox';
import type { Agent, ClassroomState, Task } from '../core/types';
import { describeUsage } from '../core/limits';
import type { RealAgents } from '../useRealAgents';
import styles from './StudentTranscript.module.css';
import { t } from '../i18n';
import { PHASE_LABELS, taskPhase } from '../core/delivery';
import { studentName } from '../core/avatars';

const s = t.transcript;

const TOOL_ICONS = { Leer: '📖', Editar: '✏️', Terminal: '⌨️', Buscar: '🔎', Otra: '🧩' } as const;

interface Props {
  state: ClassroomState;
  agent: Agent;
  real: RealAgents;
  onAnswerPermission: (taskId: string, allow: boolean, instruction?: string) => void;
  onResume: (taskId: string) => void;
  onAbandon: (taskId: string) => void;
}

/**
 * La sesión de un alumno, como la conversación de un agente en la app de
 * Claude o de Codex: lo que va haciendo en vivo, en solo lectura.
 */
export function StudentTranscript({
  state,
  agent,
  real,
  onAnswerPermission,
  onResume,
  onAbandon,
}: Props) {
  const [mode, setMode] = useState<'chat' | 'terminal'>('chat');
  // La terminal se abre en la carpeta de su tarea actual o de la última que hizo.
  const lastTask =
    agent.currentTaskId ??
    state.tasks.filter((task) => task.agentId === agent.id && !task.archived).at(-1)?.id ??
    null;
  return (
    <section className={styles.transcript} aria-label={s.label(studentName(agent))}>
      <CliBar state={state} agent={agent} real={real} />
      {real.available && real.repo && (
        <div className={styles.modeSwitch} role="tablist" aria-label={s.viewLabel}>
          {(['chat', 'terminal'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
            >
              {m === 'chat' ? s.chatTab : s.terminalTab}
            </button>
          ))}
        </div>
      )}
      {mode === 'terminal' && real.available && real.repo ? (
        <AgentTerminal key={agent.id} id={agent.id} taskId={lastTask} />
      ) : (
        <RealSession
          state={state}
          agent={agent}
          real={real}
          onAnswerPermission={onAnswerPermission}
          onResume={onResume}
          onAbandon={onAbandon}
        />
      )}
    </section>
  );
}

/**
 * Con qué trabaja el alumno: el CLI de su IA y su modelo, o qué falta para que
 * pueda trabajar (la app de escritorio, el CLI instalado, un repositorio).
 */
function CliBar({ state, agent, real }: { state: ClassroomState; agent: Agent; real: RealAgents }) {
  const provider = state.providers.find((p) => p.id === agent.providerId);
  const cli = isRealProvider(agent.providerId) ? real.clis?.[agent.providerId] : undefined;
  const blocker = !real.available
    ? s.onlyDesktop
    : !isRealProvider(agent.providerId)
      ? s.noCliYet(provider?.name)
      : !cli?.version
        ? s.cliMissing(provider?.name ?? agent.providerId)
        : !real.repo
          ? s.chooseRepo
          : null;

  return (
    <div className={styles.modeBar} data-testid="cli-alumno">
      <span className={styles.modeInfo}>
        {blocker ??
          s.cliInfo(
            provider?.name,
            cli?.version ?? '',
            agentModel(agent, real.clis, null, lastModel(state.tasks, agent.id)),
          )}
      </span>
    </div>
  );
}

/** La sesión del alumno: lo que cuenta su CLI, tarea a tarea. */
function RealSession({
  state,
  agent,
  real,
  onAnswerPermission,
  onResume,
  onAbandon,
}: {
  state: ClassroomState;
  agent: Agent;
  real: RealAgents;
  onAnswerPermission: (taskId: string, allow: boolean, instruction?: string) => void;
  onResume: (taskId: string) => void;
  onAbandon: (taskId: string) => void;
}) {
  const tasks = state.tasks.filter((t) => t.agentId === agent.id);
  const listRef = useRef<HTMLOListElement>(null);
  const total = tasks.reduce((n, t) => n + (real.live[t.id]?.length ?? 0), 0);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [total]);

  return (
    <>
      <ol ref={listRef} className={styles.entries} data-testid="transcripcion">
        {tasks.length === 0 && <li className={styles.empty}>{s.waiting(studentName(agent))}</li>}
        {tasks.map((task) => (
          <li key={task.id} className={styles.taskBlock}>
            <p className={styles.taskTitle}>
              {task.id} · {task.title}
              <span className={styles.usage}>
                {agentLabel(
                  agent,
                  state.providers.find((p) => p.id === agent.providerId)?.name,
                  real.clis,
                  task.model,
                  null,
                  taskEffort(task),
                )}
              </span>
              <TaskSpend providerId={agent.providerId} task={task} />
            </p>
            <ol className={styles.inner}>
              {(real.live[task.id] ?? []).map(({ id, event }) =>
                event.kind === 'mensaje' ? (
                  <li key={id} className={styles.message}>
                    <span className={styles.avatar} aria-hidden="true">
                      <Avatar animal={agent.animal} size={28} />
                    </span>
                    <Markdown text={event.text} onOpenFile={real.openFile} />
                  </li>
                ) : event.kind === 'herramienta' ? (
                  <li key={id} className={styles.tool} data-tool={event.tool}>
                    <span aria-hidden="true">{TOOL_ICONS[event.tool]}</span>
                    <span className={styles.toolName}>{event.tool}</span>
                    <code className={styles.target}>{event.target}</code>
                    <span className={styles.detail}>{event.detail}</span>
                  </li>
                ) : event.kind === 'resultado' ? (
                  <li key={id} className={styles.tool} data-tool="Terminal" data-ok={event.ok}>
                    <span aria-hidden="true">{event.ok ? '✓' : '✗'}</span>
                    <span className={styles.toolName}>{s.exited}</span>
                    <code className={styles.target}>{event.command}</code>
                    <span className={styles.detail}>{event.ok ? s.ok : s.failed}</span>
                  </li>
                ) : event.kind === 'aviso' ? (
                  <li key={id} className={styles.notice}>
                    {event.text}
                  </li>
                ) : event.kind === 'nota' ? (
                  <li key={id} className={styles.cliNote}>
                    <details>
                      <summary>{s.cliNote}</summary>
                      {event.text}
                    </details>
                  </li>
                ) : null,
              )}
            </ol>
            {task.permission && <PermissionBox task={task} onAnswer={onAnswerPermission} />}
            <InterruptedBox task={task} onResume={onResume} onAbandon={onAbandon} />
            {task.status === 'en_marcha' &&
              task.permission?.state !== 'pendiente' &&
              task.interruption !== 'esperando' && (
                <div className={styles.working} data-testid="trabajando">
                  <span
                    className={styles.pulse}
                    style={{ background: agent.color }}
                    aria-hidden="true"
                  />
                  {s.workingOn(task.id)}
                  {phaseSuffix(task)}…
                  <button type="button" className={styles.stop} onClick={() => real.stop(task.id)}>
                    {s.stop}
                  </button>
                </div>
              )}
            {task.failure && task.status === 'idea' && (
              <p className={styles.failure}>
                {task.denied ? s.permissionDenied : s.couldNotFinish}
                {task.failure}
              </p>
            )}
          </li>
        ))}
      </ol>
      <p className={styles.realNote}>{s.noWritingWhileWorking}</p>
    </>
  );
}

/** Lo que lleva gastado la tarea: tokens de la tarea, caché y coste, o por qué aún no se sabe. */
function TaskSpend({ providerId, task }: { providerId: string; task: Task }) {
  const spent = describeUsage(providerId, task.usage, task.status === 'en_marcha');
  return (
    <span className={styles.usage} data-testid="gasto-tarea" title={s.spendHint}>
      {spent.task} · {spent.cache} · {spent.cost}
    </span>
  );
}

/** « · explorando»: en qué anda, deducido de sus herramientas. */
function phaseSuffix(task: Task): string {
  const phase = taskPhase(task);
  return phase ? ` · ${PHASE_LABELS[phase]}` : '';
}
