// The installer for the system it runs on: a .dmg on macOS, a .deb on Linux,
// a Setup.exe on Windows.
const script = { darwin: './make-dmg.mjs', linux: './make-deb.mjs', win32: './make-exe.mjs' }[
  process.platform
];
if (!script) {
  console.error('make-installer: there is no installer for this system yet.');
  process.exit(1);
}
await import(script);
