import { describe, expect, it } from 'vitest';
import { stringsFor } from '../src/i18n';
import { quitWarning } from './quit';

const es = stringsFor('es').system.quit;

describe('aviso antes de salir', () => {
  it('sin nada a medias, sale sin preguntar', () => {
    expect(quitWarning([], [], es)).toBeNull();
  });

  it('cuenta quién trabaja y quién espera tu permiso, sin repetir', () => {
    const warning = quitWarning(['T3', 'T5'], ['T5', 'T8'], es);
    expect(warning?.title).toBe('¿Salir con 3 alumnos a medias?');
    expect(warning?.detail).toContain('Están trabajando: T3, T5.');
    expect(warning?.detail).toContain('reanudarlos');
    expect(warning?.detail).toContain('Espera tu permiso: T8.');
  });

  it('con uno solo esperando permiso, también avisa', () => {
    expect(quitWarning([], ['T2'], es)?.title).toBe('¿Salir con un alumno a medias?');
  });

  it('en inglés, lo mismo', () => {
    expect(quitWarning(['T3'], ['T8'], stringsFor('en').system.quit)).toEqual({
      title: 'Quit with 2 students mid-task?',
      detail:
        'Working now: T3. If you quit, it stops (along with anything started) and you can resume where you left off when you come back.\n\nWaiting for your permission: T8. It will still be waiting when you come back.',
    });
  });
});
