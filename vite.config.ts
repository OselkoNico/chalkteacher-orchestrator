import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { contentSecurityPolicy } from './vite.csp';

// El servidor de desarrollo solo escucha en tu propio ordenador (127.0.0.1), nunca en la red local.
export default defineConfig({
  plugins: [react(), contentSecurityPolicy()],
  server: { host: '127.0.0.1', port: 5174, strictPort: true },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
  build: { assetsInlineLimit: 0 },
  css: { modules: { localsConvention: 'camelCaseOnly' } },
  test: {
    include: ['src/**/*.test.ts', 'electron/**/*.test.ts'],
    environment: 'node',
    // Las que usan git de verdad pasan de 5 s en Windows o con el ordenador cargado.
    testTimeout: 20_000,
  },
});
