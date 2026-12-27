import { expect, it } from 'vitest';
import { isMac, shortcut } from './platform';

it('escribe los atajos como en cada sistema', () => {
  expect(shortcut('k', true)).toBe('⌘ K');
  expect(shortcut('shift+f', false)).toBe('Ctrl+SHIFT+F');
});

it('reconoce el Mac, y no confunde Windows ni Linux', () => {
  expect(isMac('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe(true);
  expect(isMac('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe(false);
  expect(isMac('Mozilla/5.0 (X11; Linux x86_64)')).toBe(false);
});
