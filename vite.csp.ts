import type { Plugin } from 'vite';

/**
 * Política de seguridad de contenido (CSP) para la versión compilada: la página
 * solo carga sus propios archivos y no puede conectarse a ningún sitio.
 * En desarrollo no se aplica porque Vite necesita inyectar código propio.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  // La terminal (xterm.js) crea sus estilos en <style>: sin scripts de fuera ni
  // conexiones, un estilo en línea no puede sacar nada de la app.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
].join('; ');

export function contentSecurityPolicy(): Plugin {
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP },
        injectTo: 'head-prepend',
      },
    ],
  };
}
