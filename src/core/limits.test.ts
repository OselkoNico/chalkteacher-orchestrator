import { describe, expect, it } from 'vitest';
import {
  claudeRateLimit,
  codexRateLimit,
  currentWindow,
  describeUsage,
  formatReset,
  limitLevel,
  mergeLimits,
  usageTotals,
} from './limits';

// Líneas reales de los CLI en el Mac de Osel (9 dic 2026, Claude Code 2.1.340 y codex-cli 0.174.0).
const CLAUDE_LINE = {
  type: 'rate_limit_event',
  rate_limit_info: {
    status: 'allowed',
    resetsAt: 1796844600,
    rateLimitType: 'five_hour',
    overageStatus: 'rejected',
    isUsingOverage: false,
    unifiedWindows: {
      five_hour: { utilization: 0.37, resetsAt: 1796844600, status: 'allowed' },
      seven_day: { utilization: 0.14, resetsAt: 1797386400, status: 'allowed' },
    },
  },
  session_id: 'dd101e12-aa78-468d-8531-9c2464664332',
};

const CODEX_LINE = {
  timestamp: '2026-12-07T15:20:21.493Z',
  type: 'event_msg',
  payload: {
    type: 'token_count',
    info: { total_token_usage: { input_tokens: 26153, cached_input_tokens: 7040 } },
    rate_limits: {
      limit_id: 'codex',
      primary: { used_percent: 1.0, window_minutes: 300, resets_at: 1796674770 },
      secondary: { used_percent: 16.0, window_minutes: 10080, resets_at: 1796981935 },
      plan_type: 'plus',
    },
  },
};

describe('límites de Claude Code', () => {
  it('lee las dos ventanas de unifiedWindows (utilization de 0 a 1, segundos)', () => {
    expect(claudeRateLimit(CLAUDE_LINE, 1000)).toEqual({
      fiveHour: { usedPercent: 37, resetsAt: 1796844600_000 },
      weekly: { usedPercent: 14, resetsAt: 1797386400_000 },
      seenAt: 1000,
    });
  });

  it('sin unifiedWindows ni utilization no inventa nada', () => {
    const line = {
      type: 'rate_limit_event',
      rate_limit_info: { status: 'allowed', resetsAt: 1796844600, rateLimitType: 'five_hour' },
    };
    expect(claudeRateLimit(line, 1000)).toBeNull();
  });

  it('con solo la ventana de rateLimitType, la usa', () => {
    const line = {
      type: 'rate_limit_event',
      rate_limit_info: { rateLimitType: 'seven_day', utilization: 0.9, resetsAt: 1797386400 },
    };
    expect(claudeRateLimit(line, 5)).toEqual({
      fiveHour: null,
      weekly: { usedPercent: 90, resetsAt: 1797386400_000 },
      seenAt: 5,
    });
  });

  it('ignora otras líneas', () => {
    expect(claudeRateLimit({ type: 'result' }, 1)).toBeNull();
  });
});

describe('límites de Codex', () => {
  it('lee primary (300 min) y secondary (10080 min) de token_count', () => {
    expect(codexRateLimit(CODEX_LINE)).toEqual({
      fiveHour: { usedPercent: 1, resetsAt: 1796674770_000 },
      weekly: { usedPercent: 16, resetsAt: 1796981935_000 },
      seenAt: Date.parse('2026-12-07T15:20:21.493Z'),
    });
  });

  it('con rate_limits null no hay dato', () => {
    const line = { ...CODEX_LINE, payload: { ...CODEX_LINE.payload, rate_limits: null } };
    expect(codexRateLimit(line)).toBeNull();
  });

  it('entiende resets_in_seconds de versiones antiguas', () => {
    const line = {
      timestamp: '2026-01-01T00:00:00.000Z',
      type: 'event_msg',
      payload: {
        type: 'token_count',
        rate_limits: { primary: { used_percent: 50, window_minutes: 300, resets_in_seconds: 60 } },
      },
    };
    expect(codexRateLimit(line)?.fiveHour).toEqual({
      usedPercent: 50,
      resetsAt: Date.parse('2026-01-01T00:01:00.000Z'),
    });
  });
});

describe('ventanas', () => {
  it('avisa al 80 % y al 95 %', () => {
    expect(limitLevel(79.9)).toBe('ok');
    expect(limitLevel(80)).toBe('aviso');
    expect(limitLevel(95)).toBe('alto');
  });

  it('una ventana que ya se reinició es «sin dato»', () => {
    const window = { usedPercent: 50, resetsAt: 2000 };
    expect(currentWindow(window, 1999)).toEqual(window);
    expect(currentWindow(window, 2000)).toBeNull();
  });

  it('se queda con lo más reciente sin perder la ventana que no se contó', () => {
    const old = {
      fiveHour: { usedPercent: 10, resetsAt: null },
      weekly: { usedPercent: 20, resetsAt: null },
      seenAt: 1,
    };
    const next = { fiveHour: { usedPercent: 30, resetsAt: null }, weekly: null, seenAt: 2 };
    expect(mergeLimits(old, next)).toEqual({
      fiveHour: { usedPercent: 30, resetsAt: null },
      weekly: { usedPercent: 20, resetsAt: null },
      seenAt: 2,
    });
    expect(mergeLimits(next, old)?.fiveHour?.usedPercent).toBe(30);
    expect(mergeLimits(old, null)).toBe(old);
  });

  it('dice la hora de reinicio en palabras', () => {
    const now = new Date(2026, 11, 9, 16, 0).getTime();
    expect(formatReset(new Date(2026, 11, 9, 18, 40).getTime(), now)).toBe('a las 18:40');
    expect(formatReset(new Date(2026, 11, 10, 9, 5).getTime(), now)).toBe('mañana a las 09:05');
    expect(formatReset(new Date(2026, 11, 11, 10, 0).getTime(), now)).toMatch(
      /^el \S+ a las 10:00$/,
    );
    expect(formatReset(null, now)).toBe('sin hora de reinicio');
  });
});

describe('consumo', () => {
  it('separa tokens de la tarea, caché y coste', () => {
    const totals = usageTotals([
      { inputTokens: 100, cachedTokens: 1000, outputTokens: 50, costUsd: 0.5 },
      { inputTokens: 10, cachedTokens: 0, outputTokens: 5, costUsd: null },
      null,
    ]);
    expect(totals).toEqual({ taskTokens: 165, cachedTokens: 1000, costUsd: 0.5, tasks: 2 });
    expect(usageTotals([]).costUsd).toBeNull();
  });

  it('dice «al finalizar» o «sin dato» cuando el CLI aún no ha contado', () => {
    expect(describeUsage('codex', null, true)).toEqual({
      task: 'al finalizar',
      cache: 'al finalizar',
      cost: 'sin dato',
    });
    expect(describeUsage('claude', null, true).cost).toBe('al finalizar');
    expect(describeUsage('claude', null, false).task).toBe('sin dato');
    const live = { inputTokens: 1200, cachedTokens: 30_000, outputTokens: 300, costUsd: null };
    expect(describeUsage('claude', live, true)).toEqual({
      task: '1,5 mil tokens',
      cache: '30 mil de caché',
      cost: 'al finalizar',
    });
    expect(describeUsage('claude', { ...live, costUsd: 0.123 }, false).cost).toBe('~0,12 $');
  });
});
