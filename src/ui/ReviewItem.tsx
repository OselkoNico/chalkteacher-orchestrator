import { desktopBridge } from '../desktop';
import { pref, setPref } from '../prefs';
import { useEffect, useRef, useState } from 'react';
import type { Task, ClassroomState } from '../core/types';
import { taskDoer } from '../core/engine';
import { agentLabel, formatTokens, taskEffort } from '../core/live';
import { checksSummary } from '../core/delivery';
import { touchesGuard } from '../core/blacklist';
import { commentPlace, currentCheckpoint, type Checkpoint } from '../core/review';
import type { RealAgents } from '../useRealAgents';
import type { ReviewHandlers } from './ProjectPanel';
import { Avatar } from './Avatar';
import { Markdown } from './Markdown';
import { ReviewDiff } from './ReviewDiff';
import { t } from '../i18n';
import styles from './ProjectPanel.module.css';
const s = t.projectPanel;
/**
 * Una entrega para revisar, con el botón de aprobar siempre a mano. Si la hizo
 * un alumno real, enseña su resumen, sus tokens y sus cambios de verdad.
 */
export function ReviewItem({
  onExpand,
  task,
  state,
  onApprove,
  onRequestChanges,
  onDiscard,
  review,
  real,
}: {
  task: Task;
  state: ClassroomState;
  onApprove: (taskId: string) => void;
  onRequestChanges?: ((taskId: string, feedback: string) => void) | undefined;
  onDiscard?: ((taskId: string) => void) | undefined;
  review?: ReviewHandlers | undefined;
  real: RealAgents;
  onExpand: (id: string) => void;
}) {
  const [asking, setAsking] = useState(false);
  const draftKey = [
    'feedback',
    real.repo,
    task.id,
    task.restoredTo ?? task.checkpoints.at(-1)?.sha ?? task.attempts,
  ].join(':');
  const [feedback, setFeedback] = useState(() => sessionStorage.getItem(draftKey) ?? '');
  const agent = state.agents.find((a) => a.id === task.agentId);
  const doer = taskDoer(state, task);
  const provider = state.providers.find((p) => p.id === task.providerId);
  const onlyReport = task.changes.length === 0;
  const guardFiles = touchesGuard(task.changes.map((c) => c.path));
  const [patch, setPatch] = useState<string | null>(null);
  const point = currentCheckpoint(task.checkpoints, task.restoredTo);
  const [split, setSplit] = useState(false);
  const [failure, setFailure] = useState('');
  const [checking, setChecking] = useState(false);
  const [opinionError, setOpinionError] = useState('');
  const [base, setBase] = useState<'original' | 'previous' | 'current'>('original');
  const [index, setIndex] = useState(-1);
  const [marks, setMarks] = useState<string[]>(
    () =>
      JSON.parse(
        pref('review:' + real.repo + ':' + task.id + ':' + point?.tree) ?? '[]',
      ) as string[],
  );
  const sequence = useRef(0);
  const [cut, setCut] = useState(false);
  const [offset, setOffset] = useState(0);
  const [catalog, setCatalog] = useState<{
    files: Task['changes'];
    total: number;
    offset: number;
  } | null>(null);
  const [attempt, retry] = useState(0);
  const [indexError, failIndex] = useState('');
  const sha = point?.sha;
  useEffect(() => {
    const bridge = desktopBridge();
    if (!real.repo || !sha || task.changes.length < 500 || !bridge?.taskFiles) return;
    let live = true;

    void bridge.taskFiles(real.repo, task.id, sha, offset).then(
      (result) => {
        if (live) {
          failIndex('');
          setCatalog({ ...result, offset });
        }
      },
      (err) => {
        if (live) failIndex(String(err));
      },
    );
    return () => {
      live = false;
    };
  }, [real.repo, sha, task.id, task.changes.length, offset, attempt]);
  const total = catalog?.total ?? task.changes.length;
  const files =
    catalog?.offset === offset ? catalog.files : task.changes.slice(offset, offset + 100);
  const partial =
    (task.changes.length >= 500 && (!catalog || marks.length < total)) ||
    cut ||
    !!failure ||
    !!indexError;
  const load = (i: number, b: typeof base) => {
    const request = ++sequence.current;
    setFailure('');
    setIndex(i);
    setBase(b);
    setPatch(null);
    void real
      .patch(
        task.id,
        point && real.repo ? { project: real.repo, sha: point.sha, index: i, base: b } : undefined,
      )
      .then((diff) => {
        if (request === sequence.current) {
          setPatch(diff);
          if (diff.includes('(cortado:')) setCut(true);
        }
      })
      .catch((e) => {
        if (request === sequence.current) setFailure(String(e));
      });
  };
  const [restoring, setRestoring] = useState(false);
  const comments = task.reviewComments;
  const error = real.taskErrors[task.id];
  // Con cambios en archivos, si probó o no es lo primero que conviene saber.
  const checks = !onlyReport || task.checks.length > 0 ? checksSummary(task.checks) : null;

  return (
    <div className={styles.review} data-testid={`revision-${task.id}`}>
      <details open>
        <summary className={styles.reviewHead}>
          {doer && <Avatar animal={doer.animal} size={20} />} <strong>{task.id}</strong>{' '}
          {task.title}
          <span className={styles.tag}>{s.inReview}</span>
        </summary>
        <div className={styles.task}>
          {agent && (
            <p className={styles.usage}>
              {agentLabel(agent, provider?.name, real.clis, task.model, null, taskEffort(task))}
            </p>
          )}
          {task.teacher && (
            <p className={styles.usage}>
              {task.teacher.name} ·{' '}
              {agentLabel(
                task,
                provider?.name,
                real.clis,
                task.model ?? task.teacher.model,
                null,
                taskEffort(task),
              )}
            </p>
          )}
          <button className={styles.expand} onClick={() => onExpand(task.id)}>
            {t.fullReview}
          </button>
          {task.doneWhen && <p>{s.doneWhen(task.doneWhen)}</p>}
          {onlyReport && <p className={styles.description}>{s.onlyReport}</p>}
          {checks && (
            <p
              className={styles.checks}
              data-tone={checks.tone}
              data-testid={`pruebas-${task.id}`}
              title={s.checksHint}
            >
              {checks.text}
            </p>
          )}
          {task.summary && <Markdown text={task.summary} onOpenFile={real.openFile} />}
          {!onlyReport && task.branch && <p className={styles.branch}>{task.branch}</p>}
          {task.denied && <p className={styles.description}>{s.deniedCheck(task.denied)}</p>}
          {guardFiles.length > 0 && (
            <p className={styles.guard} role="alert" data-testid={`toca-lista-negra-${task.id}`}>
              {s.touchesGuard(guardFiles.join(', '))}
            </p>
          )}
          {indexError && (
            <button role="alert" onClick={() => retry(attempt + 1)}>
              {indexError} · {t.loadFailed}
            </button>
          )}
          {total > 100 && (
            <div className="reviewTools">
              <button disabled={!offset} onClick={() => setOffset(offset - 100)}>
                ←
              </button>
              {offset + 1}–{Math.min(total, offset + 100)} / {total}
              <button disabled={offset + 100 >= total} onClick={() => setOffset(offset + 100)}>
                →
              </button>
            </div>
          )}
          <ul className={styles.diff} data-index-files="">
            {files.map((change, i) => (
              <li key={change.path} className={styles.change}>
                <button
                  className={styles.path}
                  aria-pressed={i + offset === index}
                  onClick={() => load(i + offset, base)}
                >
                  {change.path}
                </button>
                {point && (
                  <input
                    type="checkbox"
                    aria-label={t.reviewed + ' ' + change.path}
                    checked={marks.includes(change.path)}
                    onChange={() => {
                      const next = marks.includes(change.path)
                        ? marks.filter((x) => x !== change.path)
                        : [...marks, change.path];
                      setMarks(next);
                      setPref(
                        'review:' + real.repo + ':' + task.id + ':' + point.tree,
                        JSON.stringify(next),
                      );
                    }}
                  />
                )}
                <span className={styles.plus}>+{change.added}</span>
                <span className={styles.minus}>−{change.removed}</span>
              </li>
            ))}
          </ul>
          {task.usage && (
            <p className={styles.usage}>
              {s.tokens(
                formatTokens(task.usage.inputTokens + task.usage.cachedTokens),
                formatTokens(task.usage.cachedTokens),
                formatTokens(task.usage.outputTokens),
              )}
              {task.usage.costUsd !== null && s.estimatedCost(task.usage.costUsd.toFixed(2))}
            </p>
          )}
          {task.checkpoints.length > 1 && (
            <Checkpoints
              list={task.checkpoints}
              current={currentCheckpoint(task.checkpoints, task.restoredTo)}
              busy={restoring}
              onRestore={
                review
                  ? (sha) => {
                      setRestoring(true);
                      void review.restore(task.id, sha).finally(() => setRestoring(false));
                    }
                  : undefined
              }
            />
          )}
          {failure && (
            <button role="alert" onClick={() => load(index, base)}>
              {failure} · {t.loadFailed}
            </button>
          )}
          {point && (
            <div className="reviewTools">
              {marks.length}/{total} {t.reviewed}
              <select
                aria-label={t.original}
                value={base}
                onChange={(e) => load(index, e.target.value as typeof base)}
              >
                <option value="original">{t.original}</option>
                <option value="current">{t.currentBase}</option>
                {task.checkpoints[0] !== point && <option value="previous">{t.previous}</option>}
              </select>
              <button onClick={() => load(-1, base)}>{t.allChanges}</button>
              <button className={styles.splitToggle} onClick={() => setSplit(!split)}>
                {split ? t.unified : t.twoSides}
              </button>
            </div>
          )}
          {point && review && (
            <details className="tools">
              <summary>
                {t.opinion} · {task.providerId === 'codex' ? 'Claude' : 'Codex'}
              </summary>
              <p>{t.usesQuota}</p>
              <button
                onClick={() => {
                  setOpinionError('');
                  setChecking(true);
                  void review
                    .opinion(task.id, point.sha, checking)
                    .catch((e) => setOpinionError(String(e)))
                    .finally(() => setChecking(false));
                }}
              >
                {checking ? t.cancelAction : t.opinion}
              </button>
              {opinionError && <p role="alert">{opinionError}</p>}
              {task.opinion && (
                <>
                  <p>
                    {task.opinion.sha !== point.sha && t.obsolete} · {task.opinion.provider} ·{' '}
                    {task.opinion.sha.slice(0, 8)} ·{' '}
                    {task.opinion.usage
                      ? task.opinion.usage.inputTokens + task.opinion.usage.outputTokens
                      : '?'}{' '}
                    tokens
                  </p>
                  <p style={{ whiteSpace: 'pre-wrap' }}>{task.opinion.text}</p>
                </>
              )}
            </details>
          )}
          {partial && <p role="alert">{t.partialDiff}</p>}
          {patch !== null && (
            <ReviewDiff
              split={split}
              key={base + index}
              patch={patch}
              comments={
                base === 'original' ? comments.filter((c) => !c.sha || c.sha === point?.sha) : []
              }
              onAdd={
                base === 'original' && review && doer
                  ? (c) => review.addComment(task.id, point ? { ...c, sha: point.sha } : c)
                  : undefined
              }
              onRemove={review ? (id) => review.removeComment(task.id, id) : undefined}
            />
          )}
        </div>
      </details>
      {error && <p className={styles.error}>{error}</p>}
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.approve}
          onClick={() => {
            if (
              (!comments.length || window.confirm(t.unresolved)) &&
              (!partial || window.confirm(t.partialDiff))
            )
              onApprove(task.id);
          }}
        >
          {onlyReport ? s.approve : s.approveAndCommit}
        </button>
        {!onlyReport && (
          <button
            type="button"
            className={styles.more}
            onClick={() => {
              if (patch !== null) setPatch(null);
              else load(-1, 'original');
            }}
          >
            {patch === null ? s.showChanges : s.hideChanges}
          </button>
        )}
        {onRequestChanges && doer && (
          <button
            type="button"
            className={styles.more}
            aria-expanded={asking}
            onClick={() => setAsking((a) => !a)}
          >
            {comments.length > 0 ? s.requestChangesCount(comments.length) : s.requestChanges}
          </button>
        )}
        {onDiscard && (
          <button
            type="button"
            className={styles.more}
            title={s.discardHint}
            onClick={() => onDiscard(task.id)}
          >
            {s.discard}
          </button>
        )}
      </div>
      {/* Vuelve al mismo alumno, que sigue en su carpeta y su sesión con lo que le pidas. */}
      {asking && onRequestChanges && doer && (
        <form
          className={styles.changes}
          onSubmit={(event) => {
            event.preventDefault();
            if (!feedback.trim() && comments.length === 0) return;
            onRequestChanges(task.id, feedback.trim());
            sessionStorage.removeItem(draftKey);
            setFeedback('');
            setAsking(false);
          }}
        >
          {comments.length > 0 && (
            <div className={styles.commentList} data-testid={`comentarios-${task.id}`}>
              <p>{s.commentsTitle(comments.length)}</p>
              <ul>
                {comments.map((c) => (
                  <li key={c.id}>
                    {c.sha && c.sha !== point?.sha && t.obsolete} <code>{commentPlace(c)}</code>{' '}
                    {c.text}
                    {review && (
                      <button
                        type="button"
                        aria-label={s.removeComment}
                        title={s.removeComment}
                        onClick={() => review.removeComment(task.id, c.id)}
                      >
                        ×
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <textarea
            value={feedback}
            maxLength={2000}
            rows={3}
            placeholder={
              comments.length > 0 ? s.feedbackOptional : s.feedbackPlaceholder(doer.name)
            }
            aria-label={s.feedbackLabel(doer.name)}
            onChange={(event) => {
              setFeedback(event.target.value);
              sessionStorage.setItem(draftKey, event.target.value);
            }}
          />
          <button
            type="submit"
            className={styles.approve}
            disabled={!feedback.trim() && comments.length === 0}
          >
            {s.sendBack(doer.name)}
          </button>
        </form>
      )}
    </div>
  );
}

/**
 * Las fotos de la carpeta en cada entrega, para volver a una. Lo de ahora
 * nunca se pierde: la app lo guarda como otro punto antes de volver.
 */
function Checkpoints({
  list,
  current,
  busy,
  onRestore,
}: {
  list: readonly Checkpoint[];
  current: Checkpoint | undefined;
  busy: boolean;
  onRestore?: ((sha: string) => void) | undefined;
}) {
  const time = (at: number) =>
    new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return (
    <div className={styles.checkpoints} data-testid="puntos-de-control">
      <p className={styles.checkpointsHead} title={s.checkpointsHint}>
        {s.checkpoints}
      </p>
      <ol>
        {list.map((point, i) => {
          const now = point.sha === current?.sha;
          return (
            <li key={point.sha} data-now={now || undefined}>
              <div className={styles.checkpointText}>
                <span className={styles.checkpointName}>
                  {i + 1} · {s.checkpointKind[point.kind]}
                </span>
                <span className={styles.checkpointMeta}>
                  <span className={styles.plus}>+{point.added}</span>{' '}
                  <span className={styles.minus}>−{point.removed}</span> ·{' '}
                  {s.checkpointFiles(point.files)} · {time(point.at)}
                </span>
              </div>
              {now ? (
                <span className={styles.tag}>{s.checkpointNow}</span>
              ) : (
                onRestore && (
                  <button
                    type="button"
                    className={styles.more}
                    disabled={busy}
                    title={s.restoreHint(i + 1)}
                    onClick={() => onRestore(point.sha)}
                  >
                    {s.restoreHere}
                  </button>
                )
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
