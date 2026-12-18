import { describe, expect, it } from 'vitest';
import { dataFolder } from './dataDir';

describe('dataFolder', () => {
  const appData = '/Users/director/Library/Application Support';

  it('keeps the installed app and the dev build apart', () => {
    expect(dataFolder(appData, true)).toBe(`${appData}/Chalkteacher`);
    expect(dataFolder(appData, false)).toBe(`${appData}/chalkteacher-orchestrator`);
    expect(dataFolder(appData, true)).not.toBe(dataFolder(appData, false));
  });
});
