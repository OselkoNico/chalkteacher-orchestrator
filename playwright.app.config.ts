import { defineConfig } from '@playwright/test';

// Pruebas de la app de escritorio. Antes: npm run package (compila en .vite/).
export default defineConfig({
  testDir: './e2e-app',
  timeout: 60_000,
  forbidOnly: !!process.env.CI,
});
