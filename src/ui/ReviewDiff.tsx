import { type CSSProperties, useMemo, useRef, useState } from 'react';
import { commentPlace, parsePatch, type DiffLine, type ReviewComment } from '../core/review';
import styles from './ReviewDiff.module.css';
import { t } from '../i18n';

const s = t.projectPanel;

/** Lo que guarda un comentario nuevo; el id lo pone quien lo guarda. */
export type NewComment = Omit<ReviewComment, 'id'>;

// Empareja los dos lados de cada cambio sin alterar el índice del comentario.
function rowNumbers(lines: DiffLine[]) {
  let row = 0;
  let paired = 0;
  let remaining = 0;
  return lines.map((line, i) => {
    if (line.kind === 'quitada') {
      if (lines[i - 1]?.kind !== 'quitada') {
        paired = row;
        remaining = 0;
      }
      remaining++;
    } else if (line.kind === 'añadida' && remaining) {
      remaining--;
      return ++paired;
    } else remaining = 0;
    return ++row;
  });
}

interface Props {
  split?: boolean;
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
export function ReviewDiff({ split, patch, comments, onAdd, onRemove }: Props) {
  const lines = useMemo(() => parsePatch(patch), [patch]);
  /** La línea que estás comentando, por su posición en el diff. */
  const [open, setOpen] = useState<number | null>(null);
  const [text, setText] = useState('');

  const viewport = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  const [cursor, setCursor] = useState(-1);
  const chunk = 400;
  if (!patch) return <pre className={styles.empty}>{s.noChanges}</pre>;

  const visible = lines.slice(offset, offset + chunk);
  const rows = rowNumbers(visible);
  const at = (line: DiffLine) =>
    line.anchor && line.path
      ? comments.filter(
          (c) =>
            c.path === line.path &&
            c.line === line.anchor?.line &&
            c.removed === line.anchor.removed,
        )
      : [];

  function jump(note: boolean) {
    const indices = lines.flatMap((line, i) =>
      (note ? at(line).length > 0 : line.kind === 'tramo') ? [i] : [],
    );
    const next = indices.find((i) => i > cursor) ?? indices[0];
    if (next === undefined) return;
    setCursor(next);
    setOffset(Math.floor(next / chunk) * chunk);
    requestAnimationFrame(() =>
      viewport.current?.querySelector<HTMLElement>('[data-index="' + next + '"]')?.focus(),
    );
  }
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
    <div className={styles.diff} data-patch="" data-testid="diff-revision">
      {onAdd && <p className={styles.hint}>{s.diffHint}</p>}
      <div className="tools">
        <button onClick={() => jump(false)}>{t.nextHunk}</button>
        {comments.length > 0 && <button onClick={() => jump(true)}>{t.nextNote}</button>}
        {lines.length > chunk && (
          <>
            <button disabled={!offset} onClick={() => setOffset(offset - chunk)}>
              ←
            </button>
            {offset + 1} / {lines.length}
            <button
              disabled={offset + chunk >= lines.length}
              onClick={() => setOffset(offset + chunk)}
            >
              →
            </button>
          </>
        )}
      </div>
      <div ref={viewport} className={styles.lines} data-split={split}>
        {visible.map((line, n) => {
          const i = offset + n;
          const here = at(line);
          const place =
            line.anchor && line.path ? commentPlace({ path: line.path, ...line.anchor }) : null;
          return (
            <div
              key={i}
              style={split ? ({ '--diff-row': rows[n] } as CSSProperties) : undefined}
              data-index={i}
              tabIndex={-1}
              className={styles.row}
              data-kind={line.kind}
            >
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
