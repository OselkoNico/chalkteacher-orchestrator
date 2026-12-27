import { useState } from 'react';
import { pref, setPref } from '../prefs';
import { desktopBridge } from '../desktop';
import type { Task } from '../core/types';
import { language, t } from '../i18n';
export function Integration({ task, repo }: { task: Task; repo: string }) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const key = ['integration', repo, task.id, task.approval?.commit].join(':');
  const [result, setResult] = useState(() => ({
    status: pref(key) ?? 'unknown',
    text: '',
  }));
  const [records, setRecords] = useState(() => readRecords(key));
  const commit = task.approval?.commit;
  if (!commit) return null;
  return (
    <details className="tools">
      <summary>
        {task.id} · {task.title} ·{' '}
        {t.integrationState[['unknown', 'pending', 'integrated', 'missing'].indexOf(result.status)]}
      </summary>
      <p>
        {repo} · {task.branch} @ {commit} → {task.approval?.base}
      </p>
      {records.map(({ op, at, value }) => (
        <p key={op}>
          {t.operations[['inspect', 'merge', 'push', 'pr', 'ci', 'clean'].indexOf(op)]} ·{' '}
          {new Date(at).toLocaleString(t.locale)} · {value}
        </p>
      ))}
      {task.branch && /^tarea\/t[0-9]+[-a-z0-9]*$/.test(task.branch) && (
        <button
          onClick={() =>
            void navigator.clipboard
              .writeText('git merge ' + task.branch + '\ngit push -u origin ' + task.branch)
              .then(() => setCopied(true))
          }
        >
          {copied ? '✓ ' : ''}
          {t.copyCommand}
        </button>
      )}
      {(['inspect', 'merge', 'push', 'pr', 'ci', 'clean'] as const).map((op, i) => (
        <button
          key={op}
          disabled={busy || !ready(op, result.status, records)}
          title={ready(op, result.status, records) ? undefined : t.integrationFirst}
          onClick={() => {
            const bridge = desktopBridge();
            if (!bridge?.integrate) return;
            setBusy(true);
            void bridge
              .integrate(repo, task.id, commit, op, language)
              .then(
                (response) => {
                  setResult(response);
                  setPref(key, response.status);
                  if (response.text === '—') return;
                  const value =
                    op === 'pr' &&
                    /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(response.text)
                      ? response.text
                      : op === 'ci'
                        ? [t.system.integration.ciPending, t.system.integration.ciFailed].includes(
                            response.text,
                          )
                          ? response.text
                          : '✓'
                        : op === 'inspect'
                          ? (response.text.split('\n')[0] ?? '')
                          : '✓';
                  setPref(key + ':' + op, JSON.stringify({ value, at: Date.now() }));
                  setRecords(readRecords(key));
                },
                (e: unknown) => setResult({ status: result.status, text: plainError(e) }),
              )
              .finally(() => setBusy(false));
          }}
        >
          {t.operations[i]}
        </button>
      ))}
      <pre style={{ overflow: 'auto', whiteSpace: 'pre-wrap' }} role="status">
        {result.text}
      </pre>
    </details>
  );
}

/**
 * Cada paso, cuando tiene sentido: primero se comprueba, luego se fusiona o se
 * publica, la PR va tras publicar y la CI tras abrirla. Limpiar, solo integrada.
 */
function ready(op: string, status: string, records: { op: string }[]) {
  const done = (step: string) => records.some((x) => x.op === step);
  switch (op) {
    case 'inspect':
      return true;
    case 'merge':
      return status === 'pending';
    case 'push':
      return status === 'pending' || status === 'integrated';
    case 'pr':
      return done('push');
    case 'ci':
      return done('pr');
    case 'clean':
      return status === 'integrated';
    default:
      return false;
  }
}

/** Sin el envoltorio de Electron: «Error invoking remote method…: Error: …». */
function plainError(error: unknown) {
  return String(error instanceof Error ? error.message : error)
    .replace(/^Error invoking remote method '[^']+': /, '')
    .replace(/^Error: /, '');
}

function readRecords(key: string) {
  return ['inspect', 'merge', 'push', 'pr', 'ci', 'clean'].flatMap((op) => {
    try {
      const data = JSON.parse(pref(key + ':' + op) ?? 'null') as {
        value: string;
        at: number;
      } | null;
      return data && typeof data.value === 'string' && Number.isFinite(data.at)
        ? [{ op, ...data }]
        : [];
    } catch {
      return [];
    }
  });
}
