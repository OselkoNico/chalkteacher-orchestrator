// Builds out/make/Chalkteacher-<version>-<arch>-Setup.exe from the app that
// `electron-forge package` left in out/, with Forge's Squirrel maker (see
// forge.config.ts). It installs for the current user only, without admin
// rights. Run it on Windows: npm run dist.
import { execFileSync } from 'node:child_process';
import { copyFileSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

if (process.platform !== 'win32') {
  console.error('make-exe: the installer for Windows can only be built on Windows.');
  process.exit(1);
}
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const forge = path.resolve('node_modules', '@electron-forge', 'cli', 'dist', 'electron-forge.js');
execFileSync(process.execPath, [forge, 'make', '--skip-package'], { stdio: 'inherit' });

const outDir = path.resolve('out', 'make');
const built = path.join(outDir, 'squirrel.windows', process.arch, 'Chalkteacher-Setup.exe');
const setup = path.join(outDir, `Chalkteacher-${version}-${process.arch}-Setup.exe`);
copyFileSync(built, setup);
console.log(
  `make-exe: ${path.relative(process.cwd(), setup)} (${Math.round(statSync(setup).size / 2 ** 20)} MiB)`,
);
