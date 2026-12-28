// Builds out/make/chalkteacher_<version>_<arch>.deb from the app that
// `electron-forge package` left in out/. Uses dpkg-deb, which Debian and Ubuntu
// always have, so the installer needs no extra npm dependency. Run it on Linux:
// npm run dist.
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const { version, author } = JSON.parse(readFileSync('package.json', 'utf8'));
const arch = { x64: 'amd64', arm64: 'arm64' }[process.arch];
if (process.platform !== 'linux' || !arch) {
  console.error('make-deb: the .deb can only be built on Linux, on x64 or arm64.');
  process.exit(1);
}
const app = path.resolve('out', `Chalkteacher-linux-${process.arch}`);
if (!existsSync(app)) {
  console.error(`make-deb: ${app} not found. Run "npm run package" first.`);
  process.exit(1);
}

const outDir = path.resolve('out', 'make');
const deb = path.join(outDir, `chalkteacher_${version}_${arch}.deb`);
mkdirSync(outDir, { recursive: true });
rmSync(deb, { force: true });

// What Electron needs. The t64 names are the ones since Debian 13 and Ubuntu 24.04.
const depends = [
  'git',
  'libasound2t64 | libasound2',
  'libatk-bridge2.0-0t64 | libatk-bridge2.0-0',
  'libatspi2.0-0t64 | libatspi2.0-0',
  'libcups2t64 | libcups2',
  'libgbm1',
  'libgtk-3-0t64 | libgtk-3-0',
  'libnotify4',
  'libnss3',
  'libxkbcommon0',
  'xdg-utils',
];
// The Claude students' sandbox. Recommended, not required: Codex works without them.
const recommends = ['bubblewrap', 'socat'];

const stage = mkdtempSync(path.join(tmpdir(), 'chalkteacher-deb-'));
const at = (...parts) => {
  const file = path.join(stage, ...parts);
  mkdirSync(path.dirname(file), { recursive: true });
  return file;
};
try {
  // mkdtemp makes it private, and dpkg would give that mode to /.
  chmodSync(stage, 0o755);
  const installed = at('opt', 'Chalkteacher');
  cpSync(app, installed, { recursive: true, verbatimSymlinks: true });
  // Where the system does not allow user namespaces, Chromium's own sandbox
  // needs this helper to belong to root and be setuid.
  chmodSync(path.join(installed, 'chrome-sandbox'), 0o4755);

  symlinkSync('/opt/Chalkteacher/Chalkteacher', at('usr', 'bin', 'chalkteacher'));
  copyFileSync(
    path.resolve('branding', 'icono.png'),
    at('usr', 'share', 'icons', 'hicolor', '1024x1024', 'apps', 'chalkteacher.png'),
  );
  // Some desktops do not look at sizes above 512.
  copyFileSync(
    path.resolve('branding', 'icono.png'),
    at('usr', 'share', 'pixmaps', 'chalkteacher.png'),
  );
  copyFileSync(path.resolve('LICENSE'), at('usr', 'share', 'doc', 'chalkteacher', 'copyright'));
  writeFileSync(
    at('usr', 'share', 'applications', 'chalkteacher.desktop'),
    `[Desktop Entry]
Type=Application
Name=Chalkteacher
Comment=Your AI agents, as a classroom
Comment[es]=Tus agentes de IA, como un aula
Exec=/opt/Chalkteacher/Chalkteacher
Icon=chalkteacher
Terminal=false
Categories=Development;
StartupWMClass=chalkteacher
`,
  );
  const size = execFileSync('du', ['-sk', stage], { encoding: 'utf8' }).split('\t')[0];
  writeFileSync(
    at('DEBIAN', 'control'),
    `Package: chalkteacher
Version: ${version}
Architecture: ${arch}
Maintainer: ${author} <259553991+OselkoNico@users.noreply.github.com>
Installed-Size: ${size}
Depends: ${depends.join(', ')}
Recommends: ${recommends.join(', ')}
Section: devel
Priority: optional
Homepage: https://github.com/OselkoNico/chalkteacher-orchestrator
Description: AI agent orchestrator built around a classroom
 A teacher hands out tasks and students (Claude Code and Codex) do them, each
 on its own branch. You review every delivery.
`,
  );
  execFileSync('dpkg-deb', ['--root-owner-group', '-Zxz', '--build', stage, deb], {
    stdio: 'inherit',
  });
} finally {
  rmSync(stage, { recursive: true, force: true });
}
console.log(
  `make-deb: ${path.relative(process.cwd(), deb)} (${Math.round(statSync(deb).size / 2 ** 20)} MiB)`,
);
