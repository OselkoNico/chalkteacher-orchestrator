// Writes the legal files that ship inside the app (build/legal/):
// - LICENSE.txt: Chalkteacher's own license.
// - THIRD_PARTY_LICENSES.txt: every production dependency with its license
//   text, read from package-lock.json and node_modules.
// - LICENSES.chromium.html and LICENSE.electron.txt: Electron's own notices,
//   which electron-packager leaves next to the .app and not inside it.
// Usage: node scripts/legal.mjs [--strict]  (--strict fails if anything is missing)
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const out = path.join(root, 'build', 'legal');
const strict = process.argv.includes('--strict');
const problems = [];

const LICENSE_FILE = /^(licen[cs]e|copying|notice)(\.[a-z]+)?$/i;

/** The production packages in the lockfile: everything that is not dev-only. */
function productionPackages() {
  const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  return Object.entries(lock.packages)
    .filter(([key, info]) => key.startsWith('node_modules/') && !info.dev)
    .map(([key, info]) => ({
      dir: path.join(root, key),
      name: key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length),
      version: info.version,
      license: info.license ?? 'UNKNOWN',
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function licenseTexts(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => LICENSE_FILE.test(file))
    .sort()
    .map((file) => readFileSync(path.join(dir, file), 'utf8').trim());
}

mkdirSync(out, { recursive: true });
copyFileSync(path.join(root, 'LICENSE'), path.join(out, 'LICENSE.txt'));

const sections = productionPackages().map((pkg) => {
  const texts = licenseTexts(pkg.dir);
  if (!texts.length) problems.push(`no license file for ${pkg.name}`);
  const body = texts.length
    ? texts.join('\n\n')
    : `License: ${pkg.license} (no license file found)`;
  return `${pkg.name} ${pkg.version} (${pkg.license})\n${'-'.repeat(72)}\n${body}\n`;
});
writeFileSync(
  path.join(out, 'THIRD_PARTY_LICENSES.txt'),
  [
    'Chalkteacher includes the following third-party software. Each component',
    'keeps its own license, reproduced below. Electron and Chromium notices are',
    'in LICENSE.electron.txt and LICENSES.chromium.html, next to this file.',
    '',
    ...sections,
  ].join('\n'),
);

const electronDist = path.join(root, 'node_modules', 'electron', 'dist');
// Electron ya no se baja al instalar (npm ci), sino la primera vez que hace falta:
// sus avisos vienen con él, así que se baja aquí si aún no está.
if (!existsSync(path.join(electronDist, 'LICENSES.chromium.html'))) {
  const installer = path.join(root, 'node_modules', 'electron', 'install.js');
  if (existsSync(installer)) execFileSync(process.execPath, [installer], { stdio: 'inherit' });
}
for (const [from, to] of [
  ['LICENSES.chromium.html', 'LICENSES.chromium.html'],
  ['LICENSE', 'LICENSE.electron.txt'],
]) {
  const source = path.join(electronDist, from);
  if (existsSync(source)) copyFileSync(source, path.join(out, to));
  else problems.push(`missing ${source}`);
}

if (problems.length) {
  console[strict ? 'error' : 'warn'](`legal: ${problems.join('; ')}`);
  if (strict) process.exit(1);
}
console.log(`legal: wrote ${path.relative(root, out)}`);
