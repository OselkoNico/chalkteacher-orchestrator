import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerZIP } from '@electron-forge/maker-zip';
import { VitePlugin } from '@electron-forge/plugin-vite';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';
import { execFileSync } from 'node:child_process';
import { cpSync } from 'node:fs';
import path from 'node:path';

/**
 * Módulos nativos que Vite deja fuera del paquete (vite.main.config.ts): se
 * copian tal cual a la app (y se sacan del asar en packagerConfig).
 */
const NATIVE_MODULES = ['node-pty'];

const config: ForgeConfig = {
  packagerConfig: {
    name: 'Chalkteacher',
    icon: path.resolve('branding/Chalkteacher.icns'),
    extraResource: [
      ...['icono.png', 'icono-dormido.png'].map((file) => path.resolve('branding', file)),
      // Licencia propia y avisos de terceros (scripts/legal.mjs): Resources/legal/.
      path.resolve('build', 'legal'),
    ],
    appBundleId: 'dev.oselkonico.chalkteacher',
    // El dictado con Whisper graba el micro: macOS pide un motivo para dejarlo.
    extendInfo: {
      NSMicrophoneUsageDescription:
        'Chalkteacher records your voice only while you dictate, and transcribes it on this Mac.',
    },
    // node-pty entero fuera del asar: su `spawn-helper` hay que poder ejecutarlo.
    asar: { unpack: '**/node_modules/node-pty/**' },
  },
  // node-pty trae binarios N-API ya compilados, que valen para Electron sin
  // recompilar: compilarlo otra vez fallaría sin sus cabeceras.
  rebuildConfig: { ignoreModules: NATIVE_MODULES },
  makers: [new MakerZIP({}, ['darwin'])],
  hooks: {
    // Antes de empaquetar se regeneran los avisos legales; si falta alguno, no se empaqueta.
    prePackage: async () => {
      execFileSync(process.execPath, ['scripts/legal.mjs', '--strict'], { stdio: 'inherit' });
    },
    packageAfterCopy: async (_config, buildPath) => {
      for (const name of NATIVE_MODULES) {
        cpSync(path.resolve('node_modules', name), path.join(buildPath, 'node_modules', name), {
          recursive: true,
        });
      }
    },
  },
  plugins: [
    new VitePlugin({
      build: [
        { entry: 'electron/main.ts', config: 'vite.main.config.ts', target: 'main' },
        { entry: 'electron/preload.ts', config: 'vite.preload.config.ts', target: 'preload' },
      ],
      renderer: [{ name: 'main_window', config: 'vite.renderer.config.ts' }],
    }),
    // Fusibles de Electron: cierran puertas que esta app no necesita.
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
