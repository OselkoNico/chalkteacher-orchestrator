import { it, expect } from 'vitest';
import { desktopEventOn, desktopEvents, quietSettings, quietAt } from './quiet';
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

const storeOf = (saved: Record<string, string>) => ({
  getItem: (key: string) => saved[key] ?? null,
});

it('turns on only permissions and deliveries by default and respects explicit choices', () => {
  const on = (saved: Record<string, string>) =>
    desktopEvents.filter((x) => desktopEventOn(storeOf(saved), x));
  expect(on({})).toEqual(['permiso', 'revision']);
  expect(on({ 'notify:permiso': '0' })).toEqual(['revision']);
  expect(on({ 'notify:permiso': '0', 'notify:revision': '0', 'notify:fallo': '1' })).toEqual([
    'fallo',
  ]);
});

it('does not turn quiet hours on or off because of the new defaults', () => {
  // Never touched the settings: still no quiet hours, although two alerts are on.
  expect(quietSettings(storeOf({})).enabled).toBe(false);
  expect(quietSettings(storeOf({ 'notify:permiso': '0' })).enabled).toBe(false);
  // An alert turned on by hand in an older version keeps its quiet hours.
  expect(quietSettings(storeOf({ 'notify:fallo': '1' })).enabled).toBe(true);
  expect(quietSettings(storeOf({ 'quiet:0': '23' })).enabled).toBe(true);
  // An explicit choice always wins.
  expect(quietSettings(storeOf({ 'notify:fallo': '1', 'quiet:enabled': '0' })).enabled).toBe(false);
  expect(quietSettings(storeOf({ 'quiet:enabled': '1' })).enabled).toBe(true);
});
