import { it, expect } from 'vitest';
import { quietSettings, quietAt } from './quiet';
it('respects disabled quiet hours, previous preferences, midnight and half-open boundaries', () => {
  const storage = new Map<string, string>();
  const store = { getItem: (key: string) => storage.get(key) ?? null };
  expect(quietAt(quietSettings(store), 23)).toBe(false);
  storage.set('notify:permiso', '1');
  const settings = quietSettings(store);
  expect([21, 22, 0, 7, 8].map((x) => quietAt(settings, x))).toEqual([
    false,
    true,
    true,
    true,
    false,
  ]);
  expect(quietAt({ ...settings, start: 8 }, 8)).toBe(false);
  expect(quietAt({ ...settings, start: 6 }, 7)).toBe(true);
  storage.set('quiet:enabled', '0');
  expect(quietAt(quietSettings(store), 23)).toBe(false);
});
