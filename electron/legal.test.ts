import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LegalDocSchema, legalFile } from './legal';

describe('legalFile', () => {
  const where = {
    resourcesPath: '/Applications/Chalkteacher.app/Contents/Resources',
    appPath: '/repo',
  };

  it('reads the files shipped inside the installed app', () => {
    expect(legalFile('thirdParty', { ...where, isPackaged: true })).toBe(
      join(where.resourcesPath, 'legal', 'THIRD_PARTY_LICENSES.txt'),
    );
  });

  it('reads build/legal in the dev build', () => {
    expect(legalFile('license', { ...where, isPackaged: false })).toBe(
      join('/repo', 'build', 'legal', 'LICENSE.txt'),
    );
    expect(legalFile('chromium', { ...where, isPackaged: false })).toBe(
      join('/repo', 'build', 'legal', 'LICENSES.chromium.html'),
    );
  });

  it('only accepts the known documents', () => {
    expect(LegalDocSchema.safeParse('../../etc/passwd').success).toBe(false);
  });
});
