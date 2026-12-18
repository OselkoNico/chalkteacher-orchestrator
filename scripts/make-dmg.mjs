// Builds out/make/Chalkteacher-<version>-<arch>.dmg from the app that
// `electron-forge package` left in out/. Uses macOS's own hdiutil, so the
// installer needs no extra npm dependency. Run it on a Mac: npm run dist.
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

if (process.platform !== 'darwin') {
  console.error('make-dmg: the .dmg can only be built on macOS.');
  process.exit(1);
}

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const arch = process.arch;
const app = path.resolve('out', `Chalkteacher-darwin-${arch}`, 'Chalkteacher.app');
if (!existsSync(app)) {
  console.error(`make-dmg: ${app} not found. Run "npm run package" first.`);
  process.exit(1);
}

const outDir = path.resolve('out', 'make');
const dmg = path.join(outDir, `Chalkteacher-${version}-${arch}.dmg`);
mkdirSync(outDir, { recursive: true });
rmSync(dmg, { force: true });

// The disk image shows the app next to a shortcut to /Applications: drag one onto the other.
const stage = mkdtempSync(path.join(tmpdir(), 'chalkteacher-dmg-'));
try {
  cpSync(app, path.join(stage, 'Chalkteacher.app'), { recursive: true, verbatimSymlinks: true });
  symlinkSync('/Applications', path.join(stage, 'Applications'));
  execFileSync(
    'hdiutil',
    ['create', '-volname', 'Chalkteacher', '-srcfolder', stage, '-ov', '-format', 'UDZO', dmg],
    { stdio: 'inherit' },
  );
} finally {
  rmSync(stage, { recursive: true, force: true });
}
console.log(`make-dmg: ${path.relative(process.cwd(), dmg)}`);
