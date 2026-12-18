import { useState } from 'react';
import { pref, setPref } from '../prefs';
import { t } from '../i18n';
import type { ClassroomState } from '../core/types';
import { periodRows, completionPeriod } from '../core/coordination';
import { usageTotals } from '../core/limits';
const prefs = ['light', 'compact', 'reduced'] as const;
export function applyAppearance(repo: string) {
  const root = document.documentElement;
  for (const key of prefs) root.classList.toggle(key, localStorage.getItem('chalk:' + key) === '1');
  root.style.zoom = localStorage.getItem('chalk:scale') ?? '1';
  root.style.setProperty('--scale', root.style.zoom);
  window.dispatchEvent(new Event('scaleChange'));
  root.style.setProperty('--accent', pref('accent:' + repo) ?? '');
}
export function Appearance({ repo }: { repo: string }) {
  const [id, refresh] = useState(0);
  const change = (key: string, value: string) => {
    // Lo de la ventana se lee al arrancar desde localStorage; lo del aula va a SQLite.
    if (key.startsWith('chalk:')) localStorage.setItem(key, value);
    else setPref(key, value);
    applyAppearance(repo);
  };
  return (
    <fieldset className="tools" key={id}>
      <legend>{t.appearance}</legend>
      {prefs.map((key) => (
        <label key={key}>
          <input
            type="checkbox"
            defaultChecked={localStorage.getItem('chalk:' + key) === '1'}
            onChange={(e) => change('chalk:' + key, e.target.checked ? '1' : '0')}
          />
          {t[key]}{' '}
        </label>
      ))}
      <p className="prefHelp">{t.motionHelp}</p>
      <label>
        {t.scale}
        <select
          aria-label={t.scale}
          defaultValue={localStorage.getItem('chalk:scale') ?? '1'}
          onChange={(e) => change('chalk:scale', e.target.value)}
        >
          {[0.9, 1, 1.1, 1.25].map((x) => (
            <option key={x} value={x}>
              {Math.round(x * 100)}%
            </option>
          ))}
        </select>
      </label>
      {repo && (
        <p>
          <span className="scopeLabel">{t.roomScope}</span>
          <label>
            {t.roomName}{' '}
            <input
              defaultValue={pref('room:' + repo) ?? ''}
              maxLength={45}
              onChange={(e) => change('room:' + repo, e.target.value)}
            />
          </label>
          <input
            aria-label={t.accentName}
            title={t.accentName}
            type="color"
            defaultValue={pref('accent:' + repo) ?? '#f4e07a'}
            onChange={(e) => change('accent:' + repo, e.target.value)}
          />
        </p>
      )}
      <button
        onClick={() => {
          for (const key of [
            ...prefs.map((k) => 'chalk:' + k),
            'chalk:scale',
            'room:' + repo,
            'accent:' + repo,
          ])
            if (key.startsWith('chalk:')) localStorage.removeItem(key);
            else setPref(key, null);
          applyAppearance(repo);
          refresh(id + 1);
        }}
      >
        {t.resetPrefs}
      </button>
    </fieldset>
  );
}
export function UsagePanel({
  rooms,
  state,
  repo,
  now,
}: {
  state: ClassroomState;
  repo: string;
  rooms: import('../core/classrooms').ClassroomInfo[];
  now: number;
}) {
  const [shown, show] = useState(50);
  const [week, period] = useState(0);
  const key = 'budget:' + repo + ':' + week;
  const [filter, search] = useState('');
  const [, refresh] = useState(0);
  const start = completionPeriod(now, !!week);
  const [scope, choose] = useState(repo);
  const also = rooms.filter((x) => !x.current && x.usageRows);
  const previous = new Date(start);
  previous.setDate(previous.getDate() - (week ? 7 : 1));
  const usage = [
    ...periodRows(state, +previous).map((x) => ({ ...x, project: repo })),
    ...also.flatMap((room) => (room.usageRows ?? []).map((x) => ({ ...x, project: room.path }))),
  ]
    .filter((x) => !scope || x.project === scope)
    .map((x) => ({
      ...x,
      label: [!scope ? x.project.split('/').at(-1) : '', x.task, x.provider, x.who, x.agent]
        .filter(Boolean)
        .join(' · '),
    }));
  const rows = usage.filter((x) => x.at >= start).sort((a, b) => b.at - a.at);
  const before = usage.filter(
    (x) =>
      x.at >= +previous && x.at < start && x.label.toLowerCase().includes(filter.toLowerCase()),
  );
  const match = rows.filter((m) => m.label.toLowerCase().includes(filter.toLowerCase()));
  const limit = Number(pref(key));
  const total = usageTotals(rows.map((m) => m.usage)).taskTokens;
  const tokens = (values: typeof rows) =>
    [
      values.reduce((n, x) => n + x.usage.inputTokens, 0),
      values.reduce((n, x) => n + x.usage.cachedTokens, 0),
      values.reduce((n, x) => n + x.usage.outputTokens, 0),
    ].join(' / ') +
    ' · ' +
    (values.length && values.every((x) => x.usage.costUsd !== null)
      ? '$' + usageTotals(values.map((x) => x.usage)).costUsd?.toFixed(4)
      : '?');
  return (
    <div className="tools">
      <p>
        {scope || t.allRooms} · {t.measured}
      </p>
      {also.length > 0 && (
        <select value={scope} aria-label={t.allRooms} onChange={(e) => choose(e.target.value)}>
          <option value={repo}>{repo.split('/').at(-1)}</option>
          {also.map((room) => (
            <option key={room.path} value={room.path}>
              {room.path.split('/').at(-1)}
            </option>
          ))}
          <option value="">{t.allRooms}</option>
        </select>
      )}
      <select aria-label={t.measured} value={week} onChange={(e) => period(+e.target.value)}>
        {t.periods.map((x, i) => (
          <option key={x} value={i}>
            {x}
          </option>
        ))}
      </select>
      <input
        type="search"
        aria-label={t.usageSearch}
        placeholder="T1, codex…"
        value={filter}
        onChange={(e) => search(e.target.value)}
      />
      <details>
        <summary>
          {t.todayUsage} ·{' '}
          {usageTotals(match.map((x) => x.usage)).taskTokens.toLocaleString(t.locale)} ·{' '}
          <span title={t.previousPeriod}>Δ</span>{' '}
          {usageTotals(match.map((x) => x.usage)).taskTokens -
            usageTotals(before.map((x) => x.usage)).taskTokens}
        </summary>
        <p>{tokens(match)}</p>
        {scope !== repo && <p>{t.sourceNote}</p>}
        <div style={{ maxHeight: 240, overflow: 'auto' }}>
          {match.slice(0, shown).map((x) => (
            <p key={x.project + x.label + x.id}>
              {new Date(x.at).toLocaleString(t.locale)} · {x.label} · {tokens([x])}
            </p>
          ))}
          {shown < match.length && (
            <button onClick={() => show(shown + 50)}>{t.moreResults}</button>
          )}
        </div>
      </details>
      {scope === repo && (
        <>
          <label>
            {t.tokenBudget}{' '}
            <input
              type="number"
              min={0}
              value={limit || ''}
              onChange={(e) => {
                setPref(key, e.target.value);
                refresh((i) => i + 1);
              }}
            />
          </label>
          {limit > 0 && total >= limit && (
            <strong role="alert">
              {t.alertBudget} · {limit}
            </strong>
          )}
        </>
      )}
    </div>
  );
}
