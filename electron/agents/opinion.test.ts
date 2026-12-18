import { expect, it } from 'vitest';
import { opinion } from './opinion';
it.each(['claude', 'codex'] as const)('one explicit read-only review by %s', async (provider) => {
  const signal = new AbortController().signal;
  let runs = 0;
  const result = await opinion(provider, '+test', signal, async (options) => {
    runs++;
    expect(options.args).toContain(provider === 'claude' ? 'dontAsk' : 'read-only');
    expect(options.prompt).toContain('+test');
    expect(options.cwd).toContain('chalk-review-');
    return { ok: true, summary: 'report', sessionId: null, error: null, denied: null, usage: null };
  });
  expect(runs).toBe(1);
  expect(result.text).toBe('report');
  await expect(
    opinion(provider, 'x'.repeat(24001), signal, async () => {
      throw Error('unexpected launch');
    }),
  ).rejects.toThrow('24 000');
});
