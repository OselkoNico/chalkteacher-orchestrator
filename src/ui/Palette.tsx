import { availableCommands, bindings } from './Shortcuts';
import { pref, setPref } from '../prefs';
import { useEffect, useRef, useState } from 'react';
import { completionPeriod, periodRows } from '../core/coordination';
import { desktopBridge } from '../desktop';
import type { Classroom } from '../useClassroom';
import { t } from '../i18n';
import { shortcut } from './platform';
import { activeNotices } from '../core/notices';
import { activityWarning, taskPhase } from '../core/delivery';
import { taskDoer } from '../core/engine';
import type { Task } from '../core/types';
import type { OpenedFile } from './FileView';
import { PermissionBox } from './PermissionBox';

type Mode = 'actions' | 'files' | 'attention';
type Item = {
  label: string;
  run: () => void;
  key?: string;
  rank?: number;
  alarm?: string;
  /** Un permiso de esta aula: se responde aquí mismo, sin ir a otro sitio. */
  ask?: { id: string; task: Task };
};

/** Tras responder, la lista sube: un doble clic no puede responder también al siguiente permiso. */
const ANSWER_GAP = 500;

export function Palette({
  c,
  select,
  open,
  review,
  toggle,
  panel,
}: {
  c: Classroom;
  select: (v: string) => void;
  open: (x: Omit<OpenedFile, 'at'>) => void;
  review: (id: string) => void;
  toggle: () => void;
  panel: (id: string) => void;
}) {
  const dialog = () => document.querySelector<HTMLDialogElement>('dialog.palette');
  const keys = bindings();
  const [mode, setMode] = useState<Mode>('actions');
  const [q, query] = useState('');
  const [muted, mute] = useState<string[]>([]);
  const [status, setStatus] = useState('');
  const [after, setAfter] = useState('');
  const [count, more] = useState(100);
  const [offset, page] = useState(0);
  const [paths, results] = useState<{ files: string[]; total: number }>({ files: [], total: 0 });
  const [error, fail] = useState('');
  const [retry, again] = useState(0);
  const [now, clock] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => clock(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const [visible, show] = useState(false);
  const repo = c.real.repo;
  const answeredAt = useRef(0);
  const answer = (taskId: string, allow: boolean, instruction?: string) => {
    if (Date.now() - answeredAt.current < ANSWER_GAP) return;
    answeredAt.current = Date.now();
    c.answerPermission(taskId, allow, instruction);
    // Su botón desaparece: el foco se queda en la bandeja.
    dialog()?.querySelector('input')?.focus();
  };
  const search = q.trim().toLowerCase();
  const [matches, setMatches] = useState<import('../core/history').ChatSession[]>([]);
  const [past, read] = useState<import('../core/history').ChatSession | null>(null);
  useEffect(() => {
    if (!visible || mode !== 'actions' || search.length < 2) return;
    let live = true;
    const timer = setTimeout(() => {
      void (async () => {
        const found = [];
        for (const row of await c.history.list()) {
          if (!live) return;
          const chat = await c.history.open(row.id);
          if (chat?.lines.some((line) => line.text.toLowerCase().includes(search)))
            found.push(chat);
        }
        if (live) setMatches(found);
      })().catch((e) => {
        if (live) fail(String(e));
      });
    }, 260);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [visible, mode, search, c.history]);

  useEffect(() => {
    if (!visible || mode !== 'files' || !repo) return;
    let live = true;
    const timer = setTimeout(() => {
      void desktopBridge()
        ?.repoFiles(search, offset)
        .then(
          (x) => {
            if (live) results(x);
          },
          (e) => {
            if (live) fail(String(e));
          },
        );
    }, 120);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [visible, mode, repo, search, offset, retry]);
  const reset = (value: string, n = 0) => {
    query(value);
    more(100);
    setMatches([]);
    read(null);
    page(n);
    results({ files: [], total: 0 });
    fail('');
  };
  function launch(m: Mode) {
    reset('');
    setStatus('');
    setAfter('');
    show(true);
    setMode(m);
    dialog()?.showModal();
    dialog()?.querySelector('input')?.focus();
  }
  const registry = availableCommands(repo, {
    '1': () => select('profesor'),
    '2': () => select('pizarra'),
    '3': () => panel('revisar'),
    b: toggle,
    j: () => panel('terminal'),
    p: () => launch('files'),
    k: () => launch('actions'),
    'shift+f': () => launch('actions'),
  });
  const actions: Item[] = [
    ...registry.filter((x) => x.key !== 'k' && x.key !== 'shift+f'),
    { label: t.schoolSettings.label, run: () => select('escuela') },
  ];
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (
        e.isComposing ||
        e.defaultPrevented ||
        !(e.ctrlKey || e.metaKey) ||
        e.altKey ||
        document.querySelector('dialog[open]') ||
        (e.target instanceof Element && e.target.closest('.cm-editor,.xterm'))
      )
        return;
      const chord =
        (e.shiftKey ? 'shift+' : '') +
        (e.code.startsWith('Digit') ? e.code.slice(5) : e.key.toLowerCase());
      const key = Object.keys(keys).find((id) => keys[id] === chord);
      if (
        !key ||
        e.composedPath().some((x) => x instanceof Element && x.matches('.cm-editor,.xterm'))
      )
        return;
      const run = registry.find((action) => action.key === key)?.run;
      if (run) {
        e.preventDefault();
        run();
      }
    };
    const find = (event: Event) => {
      launch('files');
      reset(String((event as CustomEvent).detail ?? ''));
    };
    // Desde la ficha de la pizarra: la bandeja, con ese permiso a la vista.
    const inbox = (event: Event) => {
      launch('attention');
      const id = String((event as CustomEvent).detail ?? '');
      requestAnimationFrame(() => {
        const ask = dialog()?.querySelector<HTMLElement>(`[data-ask="${id}"]`);
        ask?.scrollIntoView({ block: 'nearest' });
        ask?.querySelector('button')?.focus();
      });
    };
    window.addEventListener('chalk:inbox', inbox);
    window.addEventListener('chalk:find', find);
    window.addEventListener('keydown', handle);
    return () => {
      window.removeEventListener('keydown', handle);
      window.removeEventListener('chalk:find', find);
      window.removeEventListener('chalk:inbox', inbox);
    };
  });
  const rooms = c.classrooms.filter((x) => !x.current);
  const tasks = c.state.tasks.filter((x) => !x.archived);
  const go = (id: string) => {
    const task = tasks.find((x) => x.id === id);
    if (!task) return;
    if (task.status === 'en_revision') review(id);
    else
      select(
        task.status === 'idea'
          ? 'ideas'
          : task.status === 'programada'
            ? 'programadas'
            : task.teacher
              ? 'profesor'
              : (task.agentId ?? 'pizarra'),
      );
  };
  const notices = activeNotices(c.state).sort(
    (a, b) => Number(a.kind === 'revision') - Number(b.kind === 'revision'),
  );
  const describe = (id: string) => {
    const task = tasks.find((x) => x.id === id);
    return [
      id,
      task?.title,
      taskDoer(c.state, task)?.name,
      task && t.labels.taskStatus[task.status],
      task?.waitingReason,
      task?.lastActivityAt && new Date(task.lastActivityAt).toLocaleTimeString(t.locale),
      task?.startedAt && taskPhase(task)
        ? Math.floor(Math.max(0, now - task.startedAt) / 60000) + ' min'
        : null,
    ]
      .filter(Boolean)
      .join(' · ');
  };
  useEffect(() =>
    desktopBridge()?.onNoticeClick?.((item) => {
      if (repo !== item.repo) {
        launch('attention');
        return;
      }
      const current = notices.find((x) => x.key === item.key);
      if (current) go(current.taskId);
      else {
        launch('attention');
        fail(t.noNotice);
      }
    }),
  );
  useEffect(() => {
    const raw = sessionStorage.getItem('chalk:target');
    if (!raw) return;
    const target = JSON.parse(raw) as { project: string; key: string };
    if (target.project !== repo) return;
    sessionStorage.removeItem('chalk:target');
    const notice = notices.find((x) => x.key === target.key);
    if (notice) go(notice.taskId);
    else
      queueMicrotask(() => {
        launch('attention');
        fail(t.noNotice);
      });
  });
  const [since, setSince] = useState(() => Number(pref('visit:' + repo) ?? 0));
  const budgets = [0, 1].flatMap((i) => {
    const limit = Number(pref('budget:' + repo + ':' + i));
    if (!limit) return [];
    const amount = periodRows(c.state, completionPeriod(now, !!i)).reduce(
      (n, x) => n + x.usage.inputTokens + x.usage.outputTokens,
      0,
    );
    return amount >= limit
      ? [
          {
            label:
              t.alertBudget + ' · ' + t.periods[i] + ' · ' + amount + ' / ' + limit + ' tokens',
            run: () => select('escuela'),
          },
        ]
      : [];
  });
  const pathsInUse = new Map<string, string[]>();
  for (const x of tasks)
    if (x.status === 'en_marcha' || x.status === 'en_revision')
      for (const path of new Set([...x.files, ...x.changes.map((change) => change.path)]))
        pathsInUse.set(path, [...(pathsInUse.get(path) ?? []), x.id]);
  const reason = (kind: string) =>
    t.noticeNames[['permiso', 'revision', 'fallo', 'denegado', 'interrumpida'].indexOf(kind)];
  const alarms = tasks.flatMap((x) => {
    const why = activityWarning(x, now, c.paused);
    const key = [repo, x.id, x.startedAt, why].join(':');
    if (!why || muted.includes(key) || sessionStorage.getItem('muted:' + key)) return [];
    return [{ label: describe(x.id) + ' · ' + t[why], run: () => go(x.id), alarm: key }];
  });
  const attention: Item[] = [
    ...notices.map((n) => {
      const task = n.kind === 'permiso' && tasks.find((x) => x.id === n.taskId);
      return {
        rank: n.kind === 'revision' ? 1 : 0,
        label:
          (repo?.split('/').at(-1) ?? '') + ' · ' + reason(n.kind) + ' · ' + describe(n.taskId),
        run: () => go(n.taskId),
        ...(task ? { ask: { id: n.key, task } } : {}),
      };
    }),
    ...tasks
      .filter(
        (x) => x.status === 'bloqueada' || (x.status === 'programada' && x.dependsOn.length > 0),
      )
      .map((x) => ({
        label: describe(x.id) + (taskPhase(x) ? ' · ' + t.inactive : ''),
        run: () => go(x.id),
      })),
    ...alarms,
    ...budgets,
    ...[...pathsInUse]
      .filter(([, ids]) => ids.length > 1)
      .map(([path, ids]) => ({
        label: t.sharedPath + ' · ' + path + ' · ' + ids.join(', '),
        run: () => {
          launch('files');
          reset(path);
        },
      })),
    ...rooms.flatMap((room) =>
      (room.pending ?? []).map((n) => ({
        rank: n.kind === 'revision' ? 1 : 0,
        label: [
          room.path,
          n.taskId,
          n.owner,
          reason(n.kind),
          n.title,
          t.savedAt,
          room.savedAt ? new Date(room.savedAt).toLocaleString(t.locale) : '—',
        ].join(' · '),
        run: () => {
          sessionStorage.setItem(
            'chalk:target',
            JSON.stringify({ project: room.path, key: n.key }),
          );
          void c.openClassroom(room.path);
        },
      })),
    ),
  ];
  attention.sort((a, b) => (a.rank ?? 2) - (b.rank ?? 2));
  const from = after ? new Date(after + 'T00:00:00').getTime() : 0;
  const filtered = tasks.filter(
    (x) => (!status || status === x.status) && (x.lastActivityAt ?? x.createdAt) >= from,
  );
  const items: Item[] = !visible
    ? []
    : mode === 'files'
      ? [
          ...paths.files.map((path) => ({
            label: path,
            run: () => open({ path, taskId: null, owner: null }),
          })),
          ...tasks
            .filter((x) => ['en_revision', 'en_marcha', 'terminada'].includes(x.status))
            .flatMap((x) =>
              [...new Set([...x.files, ...x.changes.map((change) => change.path)])]
                .filter((p) => p.toLowerCase().includes(search))
                .map((path) => ({
                  label: x.id + ' · ' + path,
                  run: () =>
                    open({
                      path,
                      taskId: x.id,
                      branch: x.branch,
                      owner: taskDoer(c.state, x)?.name ?? x.id,
                    }),
                })),
            ),
        ]
      : (mode === 'attention'
          ? attention
          : [
              ...(status || after ? [] : actions),
              ...(status || after ? [] : rooms).map((x) => ({
                label: x.path,
                run: () => void c.openClassroom(x.path),
              })),
              ...(status || after ? [] : c.state.agents).map((x) => ({
                label: x.name,
                run: () => select(x.id),
              })),
              ...filtered.map((x) => ({ label: describe(x.id), run: () => go(x.id) })),
              ...c.state.log
                .filter((x) => !status && x.at >= from)
                .map((x) => ({ label: x.text, run: () => panel('historial') })),
            ]
        ).filter((x) => x.label.toLowerCase().includes(search));
  const label = mode === 'files' ? t.searchFile : mode === 'attention' ? t.attention : t.commands;
  function choose(item: Item) {
    dialog()?.close();
    item.run();
  }
  return (
    <>
      <button title={t.commands} onClick={registry.find((x) => x.key === 'k')?.run}>
        {shortcut(keys['k'] ?? 'k')}
      </button>
      <button
        title={t.inboxHelp}
        onClick={() => {
          setSince(Number(pref('visit:' + repo) ?? 0));
          setPref('visit:' + repo, String(Date.now()));
          launch('attention');
        }}
      >
        {t.attention} · {attention.length}
      </button>
      <dialog
        className="palette"

        aria-label={label}
        onClose={() => {
          if (!dialog()?.open) show(false);
        }}
        onKeyDown={(e) => {
          if (
            e.nativeEvent.isComposing ||
            (e.target instanceof Element && e.target.matches('select,textarea,input[type=date]'))
          )
            return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const controls = Array.from(
              e.currentTarget.querySelectorAll<HTMLElement>(
                'input:not([type=date]),button:not(:disabled)',
              ),
            );
            const i = controls.indexOf(document.activeElement as HTMLElement);
            controls[
              (controls.length + i + (e.key === 'ArrowDown' ? 1 : -1)) % controls.length
            ]?.focus();
          }
        }}
      >
        <header className="paletteHead">
          <h3>
            {label} · {repo?.split('/').at(-1)}
          </h3>
          <button aria-label={t.closePalette} onClick={() => dialog()?.close()}>
            <svg
              width="18"
              height="18"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M5 5l10 10M5 15L15 5" />
            </svg>
          </button>
        </header>
        {mode === 'attention' && <p className="inboxHelp">{t.inboxHelp}</p>}
        <input
          aria-label={label}
          placeholder={label}
          value={q}
          onChange={(e) => reset(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && items[0]) choose(items[0]);
          }}
        />
        {mode === 'actions' && (
          <details className="filterDisclosure">
            <summary>
              {t.showFilters}
              {(status || after) &&
                ' · ' +
                  [status && t.labels.taskStatus[status as keyof typeof t.labels.taskStatus], after]
                    .filter(Boolean)
                    .join(' · ')}
            </summary>
            <div className="searchFilters">
              <select
                aria-label={t.allStates}
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="">{t.allStates}</option>
                {Object.entries(t.labels.taskStatus).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
              <label>
                {t.dateFilter}{' '}
                <input type="date" value={after} onChange={(e) => setAfter(e.target.value)} />
              </label>
            </div>
          </details>
        )}
        {mode === 'attention' && (
          <details>
            <summary>
              {t.dailySummary} · {attention.length} ·{' '}
              {c.state.tasks
                .flatMap((x) => x.measurements ?? [])
                .concat(c.state.teacherUsage ?? [])
                .filter((x) => x.at > since)
                .reduce((n, x) => n + x.usage.inputTokens + x.usage.outputTokens, 0)}{' '}
              tokens
            </summary>
            {c.state.log
              .filter((x) => x.at > since)
              .slice(-20)
              .map((x) => (
                <p key={x.id}>{x.text}</p>
              ))}
          </details>
        )}
        {error && (
          <button
            onClick={() => {
              again(retry + 1);
              fail('');
            }}
          >
            {error} · {t.loadFailed}
          </button>
        )}
        {matches
          .filter((x) => !status && x.updatedAt >= from)
          .map((x) => (
            <button key={x.id} onClick={() => read(x)}>
              {t.teacherChat.history} · {x.title}
            </button>
          ))}
        {past && (
          <article>
            {past.lines.map((x, i) => (
              <p key={i}>
                <strong>{x.from}</strong> · {x.text}
              </p>
            ))}
          </article>
        )}
        {items.slice(0, count).map((x, i) =>
          x.ask ? (
            <div className="ask" key={x.ask.id} data-ask={x.ask.task.id}>
              <button onClick={() => choose(x)}>{x.label}</button>
              <PermissionBox task={x.ask.task} onAnswer={answer} />
            </div>
          ) : x.alarm ? (
            <div className="alarm" key={x.alarm}>
              <button onClick={() => choose(x)}>{x.label}</button>
              <button
                onClick={() => {
                  sessionStorage.setItem('muted:' + x.alarm, '1');
                  if (x.alarm) mute([...muted, x.alarm]);
                }}
              >
                {t.mute}
              </button>
            </div>
          ) : (
            <button key={i} onClick={() => choose(x)}>
              {x.key && <kbd>{shortcut(keys[x.key] ?? x.key)} · </kbd>}
              {x.label}
            </button>
          ),
        )}
        {items.length > count && (
          <button onClick={() => more(count + 100)}>
            {t.moreResults} · {count} / {items.length}
          </button>
        )}
        {!items.length && !matches.length && (
          <p>{mode === 'attention' && !search ? t.emptyInbox : '—'}</p>
        )}
        {mode === 'files' && (
          <footer>
            <button disabled={!offset} onClick={() => reset(q, offset - 80)}>
              ←
            </button>
            {offset + paths.files.length} / {paths.total}
            <button disabled={offset + 80 >= paths.total} onClick={() => reset(q, offset + 80)}>
              →
            </button>
          </footer>
        )}
      </dialog>
    </>
  );
}
