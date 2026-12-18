import { createPortal } from 'react-dom';
import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import type { Classroom } from '../useClassroom';

export function Trash({ classroom: c }: { classroom: Classroom }) {
  const items = c.state.tasks.filter((x) => x.trashFrom);
  const task = c.state.tasks.find((x) => x.id === c.trashId);
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const id = task?.id;
  useEffect(() => {
    if (id) {
      dialog.current?.showModal();
      dialog.current?.querySelector('button')?.focus();
    }
  }, [id]);
  const action = (mode: 'recover' | 'purge' | 'discard') => {
    if (!task || busy) return;
    setBusy(true);
    void c
      .trashAction(task.id, mode)
      .catch((e) => setError(String(e)))
      .finally(() => setBusy(false));
  };
  const choose = (id: string | null) => {
    setError('');
    c.discard(id);
  };
  return (
    <>
      {items.length > 0 && (
        <details className="tools">
          <summary>
            {t.trash} · {items.length}
          </summary>
          {items.map((x) => (
            <button key={x.id} onClick={() => choose(x.id)}>
              {x.id} · {x.title} · {t.recover}
            </button>
          ))}
        </details>
      )}
      {task &&
        createPortal(
          <dialog
            ref={dialog}
            aria-labelledby="trash-title"
            onCancel={(e) => {
              e.preventDefault();
              if (!busy) choose(null);
            }}
          >
            <h2 id="trash-title">
              {t.trash} · {task.id} · {task.title}
            </h2>
            <p>
              {c.real.repo} · {task.branch ?? t.ideaOnly}
            </p>
            <p>{[...new Set([...task.files, ...task.changes.map((x) => x.path)])].join(', ')}</p>
            <p>
              {t.waitingOn} ·{' '}
              {c.state.tasks
                .filter((x) => x.dependsOn.includes(task.id))
                .map((x) => x.id)
                .join(', ') || '—'}
            </p>
            {task.branch && <p>{task.trashFrom ? t.lostWork : t.keepWork}</p>}
            {error && <p role="alert">{error}</p>}
            <fieldset disabled={busy}>
              <button onClick={() => choose(null)}>{t.cancelAction}</button>
              {task.trashFrom ? (
                <>
                  <button onClick={() => action('recover')}>{t.recover}</button>
                  <button onClick={() => action('purge')}>{t.purge}</button>
                </>
              ) : (
                <button onClick={() => action('discard')}>{t.trash}</button>
              )}
            </fieldset>
          </dialog>,
          document.body,
        )}
    </>
  );
}
