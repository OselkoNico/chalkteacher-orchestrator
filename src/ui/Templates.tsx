import { useState } from 'react';
import { pref, setPref } from '../prefs';
import {
  AutomationTemplateSchema,
  IdeaTemplateSchema,
  cronProblem,
  type IdeaTemplate,
} from '../core/automations';
import { validateNewTask } from '../core/engine';
import type { Classroom } from '../useClassroom';
import { t } from '../i18n';
export function Templates({ classroom: c }: { classroom: Classroom }) {
  const key = 'templates:' + c.real.repo;
  const [list, setList] = useState<IdeaTemplate[]>(() => {
    try {
      const parsed = IdeaTemplateSchema.array().safeParse(JSON.parse(pref(key) ?? 'null'));
      if (parsed.success) return parsed.data;
    } catch {
      /* fallback */
    }
    return t.templateNames.map((title, i) =>
      IdeaTemplateSchema.parse({ title, description: t.templateTexts[i] }),
    );
  });
  const [selected, setSelected] = useState(0);
  const [cron, setCron] = useState('');
  const [message, setMessage] = useState('');
  const current = list[selected];
  function save(next: IdeaTemplate[], index: number) {
    setPref(key, JSON.stringify(next));
    setList(next);
    setSelected(index);
    setMessage('');
  }
  return (
    <details className="ideaEditor">
      <summary>{t.templates}</summary>
      <div className="ideaSheet">
        <select
          aria-label={t.templates}
          value={selected}
          onChange={(e) => {
            setSelected(+e.target.value);
            setMessage('');
            setCron('');
          }}
        >
          {list.map((x, i) => (
            <option value={i} key={i}>
              {x.title}
            </option>
          ))}
          <option value={list.length}>{t.newTemplate}</option>
        </select>
        <form
          className="template"
          key={selected + ':' + (current?.title ?? '')}
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const read = (k: string) => String(form.get(k) ?? '');
            const split = (k: string) =>
              read(k)
                .split(/[,\s]+/)
                .filter(Boolean);
            const data = IdeaTemplateSchema.safeParse({
              ...Object.fromEntries(form),
              gate: form.has('gate'),
              files: split('files'),
              request: read('request') || null,
            });
            if (!data.success) {
              setMessage(data.error.message);
              return;
            }
            // Las ideas no llevan IA: se elige al mandarlas a la pizarra.
            const input = {
              ...data.data,
              providerId: '',
              assignedAgentId: null,
              zone: data.data.zone || 'general',
              start: 'idea',
              dependsOn: split('depends'),
              scheduledAt: null,
            };
            const check = validateNewTask(c.state, input);
            if (!check.ok) {
              setMessage(check.errors.join(' · '));
              return;
            }
            const mode = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value');
            if (!mode || mode === 'idea') {
              c.addIdea(input);
              setMessage('✓ ' + t.newIdea);
            } else if (mode === 'schedule') {
              const problem = cronProblem(cron, Date.now());
              if (problem || input.dependsOn.length || c.state.automations.length >= 20) {
                setMessage(problem ?? t.fields[8] + ' / max 20');
                return;
              }
              const automation = AutomationTemplateSchema.safeParse({
                ...data.data,
                providerId: read('scheduleProvider'),
                zone: data.data.zone || 'general',
              });
              if (!automation.success) {
                setMessage(t.blackboard.chooseAi);
                return;
              }
              c.schedule(automation.data, cron);
              setCron('');
              setMessage('✓ ' + t.blackboard.automations);
            } else if (mode === 'copy') save([...list, data.data], list.length);
            else {
              const next = list.slice();
              next[selected] = data.data;
              save(next, selected);
              setMessage(t.saveOk);
            }
          }}
        >
          <label>
            {t.fields[0]}
            <input
              name="title"
              required
              minLength={3}
              maxLength={120}
              defaultValue={current?.title ?? ''}
            />
          </label>
          <label>
            {t.fields[1]}
            <textarea
              name="description"
              rows={3}
              maxLength={2000}
              defaultValue={current?.description ?? ''}
            />
          </label>
          <button className="createIdea" value="idea">
            {t.newIdea}
          </button>
          <details>
            <summary>{t.advanced}</summary>
            <div className="ideaFields">
              {(['request', 'doneWhen', 'limits', 'zone', 'files'] as const).map((field, i) => (
                <label key={field}>
                  {t.fields[i + 2]}
                  <textarea
                    name={field}
                    rows={field === 'request' ? 2 : 1}
                    defaultValue={
                      field === 'files' ? current?.files.join(', ') : (current?.[field] ?? '')
                    }
                  />
                </label>
              ))}
              <label>
                {t.fields[8]}
                <input name="depends" placeholder="T1, T2" />
              </label>
              <label>
                {t.levelName}
                <select name="budget" defaultValue={current?.budget ?? 'medio'}>
                  {(['bajo', 'medio', 'alto'] as const).map((x) => (
                    <option key={x} value={x}>
                      {t.blackboard.level(x)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="gateCheck">
                <input name="gate" type="checkbox" defaultChecked={current?.gate} />
                {t.fields[7]}
              </label>
            </div>
          </details>
          <details>
            <summary>{t.manageTemplate}</summary>
            <div className="ideaButtons">
              <button value="save">{t.saveTemplate}</button>
              <button value="copy">{t.duplicate}</button>
              {current && (
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(t.deleteTemplate + ' · ' + current.title))
                      save(
                        list.filter((_, i) => i !== selected),
                        0,
                      );
                  }}
                >
                  {t.deleteTemplate}
                </button>
              )}
            </div>
          </details>
          <details>
            <summary>{t.scheduleIdea}</summary>
            <div className="ideaButtons">
              <label>
                cron{' '}
                <input
                  value={cron}
                  onChange={(e) => setCron(e.target.value)}
                  placeholder="0 9 * * 1-5"
                />
              </label>
              <label>
                {t.blackboard.chooseAi}
                <select name="scheduleProvider" defaultValue="">
                  <option value="">{t.blackboard.noAiYet}</option>
                  {c.state.providers.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </label>
              <p>{t.quotaNote}</p>
              <button disabled={!cron} value="schedule">
                {t.blackboard.automations}
              </button>
            </div>
          </details>
          <output role="status">{message}</output>
        </form>
      </div>
    </details>
  );
}
