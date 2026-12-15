import { useMemo, useState } from 'react';
import { commentPlace, parsePatch, type DiffLine, type ReviewComment } from '../core/review';
import styles from './ReviewDiff.module.css';
import { t } from '../i18n';

const s = t.projectPanel;

/** Lo que guarda un comentario nuevo; el id lo pone quien lo guarda. */
export type NewComment = Omit<ReviewComment, 'id'>;

interface Props {
  patch: string;
  comments: readonly ReviewComment[];
  /** Sin él, el diff solo se mira. */
  onAdd?: ((comment: NewComment) => void) | undefined;
  onRemove?: ((commentId: string) => void) | undefined;
}

/**
 * El diff de una entrega, línea a línea. Pulsando el número de una línea se
 * le deja un comentario; los comentarios se ven debajo de su línea y viajan
 * con «Pedir cambios».
 */
export function ReviewDiff({ patch, comments, onAdd, onRemove }: Props) {
  const lines = useMemo(() => parsePatch(patch), [patch]);
  /** La línea que estás comentando, por su posición en el diff. */
  const [open, setOpen] = useState<number | null>(null);
  const [text, setText] = useState('');

  if (!patch) return <pre className={styles.empty}>{s.noChanges}</pre>;

  const at = (line: DiffLine) =>
    line.anchor && line.path
      ? comments.filter(
          (c) =>
            c.path === line.path &&
            c.line === line.anchor?.line &&
            c.removed === line.anchor.removed,
        )
      : [];

  function save(line: DiffLine) {
    if (!onAdd || !line.anchor || !line.path || !text.trim()) return;
    onAdd({
      path: line.path,
      line: line.anchor.line,
      removed: line.anchor.removed,
      quote: line.text.slice(1).trim().slice(0, 160),
      text: text.trim().slice(0, 500),
    });
    setText('');
    setOpen(null);
  }

  return (
    <div className={styles.diff} data-testid="diff-revision">
      {onAdd && <p className={styles.hint}>{s.diffHint}</p>}
      <div className={styles.lines}>
        {lines.map((line, i) => {
          const here = at(line);
          const place =
            line.anchor && line.path ? commentPlace({ path: line.path, ...line.anchor }) : null;
          return (
            <div key={i} className={styles.row} data-kind={line.kind}>
              <div className={styles.line}>
                {place && onAdd ? (
                  <button
                    type="button"
                    className={styles.number}
                    aria-label={s.commentLine(place)}
                    title={s.commentLine(place)}
                    onClick={() => {
                      setOpen(open === i ? null : i);
                      setText('');
                    }}
                  >
                    {line.anchor?.line}
                  </button>
                ) : (
                  <span className={styles.number}>{line.anchor?.line ?? ''}</span>
                )}
                <code className={styles.code}>{line.text || ' '}</code>
              </div>
              {here.map((comment) => (
                <div key={comment.id} className={styles.comment} data-testid="comentario-linea">
                  <span>{comment.text}</span>
                  {onRemove && (
                    <button
                      type="button"
                      aria-label={s.removeComment}
                      title={s.removeComment}
                      onClick={() => onRemove(comment.id)}
                    >
                      ×
                    </button>
                  )}
                </div>
              ))}
              {open === i && place && (
                <form
                  className={styles.form}
                  onSubmit={(event) => {
                    event.preventDefault();
                    save(line);
                  }}
                >
                  <textarea
                    autoFocus
                    rows={2}
                    maxLength={500}
                    value={text}
                    aria-label={s.commentLine(place)}
                    placeholder={s.commentPlaceholder}
                    onChange={(event) => setText(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') setOpen(null);
                      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) save(line);
                    }}
                  />
                  <div className={styles.buttons}>
                    <button type="submit" disabled={!text.trim()}>
                      {s.addComment}
                    </button>
                    <button type="button" onClick={() => setOpen(null)}>
                      {s.cancel}
                    </button>
                  </div>
                </form>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
