import { defineConfig } from 'vite';

// Proceso principal. Forge añade la entrada, el formato y los módulos externos.
// node:sqlite solo existe con el prefijo «node:» y Forge no lo marca como externo:
// sin esto, Vite lo cambia por un módulo vacío y la app no arranca.
// node-pty es un módulo nativo: Vite no lo empaqueta; se copia aparte (forge.config.ts).
export default defineConfig({
  build: { rollupOptions: { external: ['node:sqlite', 'node-pty'] } },
});
