// node-pty publica su `spawn-helper` de macOS sin permiso de ejecución, y sin
// él no se puede abrir ninguna terminal («posix_spawnp failed»). Se arregla
// tras cada instalación.
import { chmodSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const prebuilds = join('node_modules', 'node-pty', 'prebuilds');
if (existsSync(prebuilds)) {
  for (const platform of readdirSync(prebuilds)) {
    const helper = join(prebuilds, platform, 'spawn-helper');
    if (existsSync(helper)) chmodSync(helper, 0o755);
  }
}
