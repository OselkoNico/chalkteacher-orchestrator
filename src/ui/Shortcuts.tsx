import { useState } from 'react';
import { pref, setPref } from '../prefs';
import { t } from '../i18n';
import { shortcut } from './platform';
export const commands = {
  k: t.commands,
  p: t.searchFile,
  b: t.focusMode,
  j: 'Terminal',
  '1': t.teacherLines.title(''),
  '2': t.agentList.board,
  '3': t.projectPanel.tabs.review,
  'shift+f': t.historySearch,
};
export function availableCommands(
  repo: string | null,
  run: Record<keyof typeof commands, () => void>,
) {
  return (Object.keys(commands) as (keyof typeof commands)[])
    .filter((key) => repo || !['j', 'p', '3'].includes(key))
    .map((key) => ({ key, label: commands[key], run: run[key] }));
}
const allowed = [
  ...Object.keys(commands),
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  'shift+b',
  'shift+j',
  'shift+k',
  'shift+1',
  'shift+2',
  'shift+3',
];
export function bindings() {
  const result: Record<string, string> = {};
  for (const id of Object.keys(commands)) {
    const key = pref('shortcut:' + id);
    result[id] = key && allowed.includes(key) ? key : id;
  }
  return result;
}
export function Shortcuts() {
  const [keys, change] = useState(bindings);
  return (
    <div className="tools">
      {Object.entries(commands).map(([id, label]) => (
        <label
          key={id}
          style={{ display: 'flex', justifyContent: 'space-between', marginBlock: 4 }}
        >
          {label}
          <select
            value={keys[id]}
            onChange={(e) => {
              setPref('shortcut:' + id, e.target.value);
              change(bindings());
            }}
          >
            {allowed.map((key) => (
              <option
                key={key}
                value={key}
                disabled={key !== keys[id] && Object.values(keys).includes(key)}
              >
                {shortcut(key)}
              </option>
            ))}
          </select>
        </label>
      ))}
      <button
        onClick={() => {
          Object.keys(commands).forEach((id) => setPref('shortcut:' + id, null));
          change(bindings());
        }}
      >
        {t.resetPrefs} · {t.keys}
      </button>
    </div>
  );
}
