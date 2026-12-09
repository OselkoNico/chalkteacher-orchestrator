import { describe, expect, it } from 'vitest';
import { quitWarning } from './quit';

describe('aviso antes de salir', () => {
  it('sin nada a medias, sale sin preguntar', () => {
    expect(quitWarning([], [])).toBeNull();
  });

  it('cuenta quién trabaja y quién espera tu permiso, sin repetir', () => {
    const warning = quitWarning(['T3', 'T5'], ['T5', 'T8']);
    expect(warning?.title).toBe('¿Salir con 3 alumnos a medias?');
    expect(warning?.detail).toContain('Están trabajando: T3, T5.');
    expect(warning?.detail).toContain('reanudarlos');
    expect(warning?.detail).toContain('Espera tu permiso: T8.');
  });

  it('con uno solo esperando permiso, también avisa', () => {
    expect(quitWarning([], ['T2'])?.title).toBe('¿Salir con un alumno a medias?');
  });
});
