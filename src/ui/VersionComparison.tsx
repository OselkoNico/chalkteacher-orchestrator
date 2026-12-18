import { useState } from 'react';
import type { FileRow } from '../core/versions';
import type { RealAgents } from '../useRealAgents';
import { t } from '../i18n';
export function VersionComparison({ row, real }: { row: FileRow; real: RealAgents }) {
  const [entries, show] = useState<string[]>([]);
  const [busy, load] = useState(false);
  const [left, a] = useState(0),
    [right, b] = useState(1);
  async function compare() {
    load(true);
    try {
      const data = await Promise.all(
        [left, right].map(async (i) => {
          const origin = row.origins[i];
          if (!origin) return t.unavailable;
          const result = await real.readFile({
            taskId: origin.taskId,
            path: row.path,
            branch: origin.branch,
          });
          return result.kind === 'texto' ? result.content : result.reason;
        }),
      );
      show(data);
    } finally {
      load(false);
    }
  }
  return (
    <div className="tools">
      {[a, b].map((set, i) => (
        <select
          key={i}
          aria-label={t.comparison + ' ' + (i + 1)}
          value={i ? right : left}
          onChange={(e) => {
            set(+e.target.value);
            show([]);
          }}
          disabled={busy}
        >
          {row.origins.map((o, n) => (
            <option key={n} value={n}>
              {o.owner ?? t.localCopy}
            </option>
          ))}
        </select>
      ))}
      <button disabled={left === right || busy} onClick={() => void compare()}>
        {t.comparison}
      </button>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 12,
          maxHeight: 320,
          overflow: 'auto',
        }}
      >
        {entries.map((value, i) => (
          <pre key={i} style={{ overflow: 'auto', fontSize: 13 }}>
            {value}
          </pre>
        ))}
      </div>
    </div>
  );
}
