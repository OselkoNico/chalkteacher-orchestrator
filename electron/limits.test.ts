import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLimits, readCodexLimits } from './limits';

const tokenCount = (timestamp: string, primary: number | null) =>
  JSON.stringify({
    timestamp,
    type: 'event_msg',
    payload: {
      type: 'token_count',
      rate_limits:
        primary === null
          ? null
          : {
              primary: { used_percent: primary, window_minutes: 300, resets_at: 1796674770 },
              secondary: { used_percent: 16, window_minutes: 10080, resets_at: 1796981935 },
            },
    },
  });

let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'codex-home-'));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

async function session(day: string, name: string, lines: string[], mtime: number) {
  const dir = join(home, 'sessions', ...day.split('/'));
  await mkdir(dir, { recursive: true });
  const file = join(dir, `rollout-${name}.jsonl`);
  await writeFile(file, `${lines.join('\n')}\n`);
  await utimes(file, mtime, mtime);
}

describe('límites de Codex en sus sesiones', () => {
  it('se queda con el último token_count que trae límites, saltando los vacíos', async () => {
    await session(
      '2026/12/07',
      'a',
      [tokenCount('2026-12-07T15:20:00.000Z', 1), tokenCount('2026-12-07T15:21:00.000Z', 4)],
      1000,
    );
    // La más reciente no trae límites (rate_limits: null): no tapa a la anterior.
    await session(
      '2026/12/09',
      'b',
      ['{"type":"session_meta"}', tokenCount('2026-12-09T13:10:00.000Z', null)],
      2000,
    );
    const found = await readCodexLimits(home);
    expect(found?.fiveHour?.usedPercent).toBe(4);
    expect(found?.weekly?.usedPercent).toBe(16);
    expect(found?.seenAt).toBe(Date.parse('2026-12-07T15:21:00.000Z'));
  });

  it('salta muchas sesiones recientes sin límites (Codex Desktop) hasta dar con una que sí', async () => {
    await session('2026/12/07', 'cli', [tokenCount('2026-12-07T15:20:00.000Z', 7)], 1000);
    for (let i = 0; i < 40; i += 1) {
      await session(
        '2026/12/09',
        `desktop-${i}`,
        [tokenCount('2026-12-09T14:10:00.000Z', null)],
        2000 + i,
      );
    }
    expect((await readCodexLimits(home))?.fiveHour?.usedPercent).toBe(7);
  });

  it('sin carpeta de sesiones, no hay dato', async () => {
    expect(await readCodexLimits(join(home, 'no-existe'))).toBeNull();
  });
});

describe('createLimits', () => {
  it('avisa solo cuando cambia y guarda lo que cuenta Claude', async () => {
    await session('2026/12/09', 'c', [tokenCount('2026-12-09T10:00:00.000Z', 30)], 1000);
    const saved: string[] = [];
    const onChange = vi.fn();
    const limits = createLimits({
      codexHome: home,
      load: () => null,
      save: (value) => saved.push(value),
      onChange,
    });
    await limits.refresh();
    await limits.refresh();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(limits.current().codex?.fiveHour?.usedPercent).toBe(30);

    limits.recordClaude({ fiveHour: { usedPercent: 37, resetsAt: null }, weekly: null, seenAt: 5 });
    expect(limits.current().claude?.fiveHour?.usedPercent).toBe(37);
    expect(saved).toHaveLength(1);

    // Al volver a abrir la app, lo de Claude sigue ahí.
    const again = createLimits({
      codexHome: home,
      load: () => saved[0] ?? null,
      save: () => undefined,
      onChange: () => undefined,
    });
    expect(again.current().claude?.fiveHour?.usedPercent).toBe(37);
  });
});
