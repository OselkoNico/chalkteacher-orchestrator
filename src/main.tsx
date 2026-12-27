import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
// Letras empaquetadas con la app: nada se descarga de internet (la CSP lo impide).
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import '@fontsource/kalam/400.css';
import '@fontsource/kalam/700.css';
import '@fontsource/cabin-sketch/700.css';
import './global.css';
import { desktopBridge } from './desktop';
import { language } from './i18n';
import { loadPrefs } from './prefs';

document.documentElement.lang = language;
// Los diálogos del sistema los pone el proceso principal: que salgan en este idioma.
void desktopBridge()?.setLanguage(language);

const root = document.getElementById('root');
if (!root) throw new Error('Falta el elemento #root en index.html');

// Las preferencias de SQLite se leen antes de pintar: los componentes las usan al instante.
void loadPrefs()
  .catch((error: unknown) => console.error(error))
  .then(() =>
    createRoot(root).render(
      <StrictMode>
        <App />
      </StrictMode>,
    ),
  );
