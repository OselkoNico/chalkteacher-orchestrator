/**
 * El icono del Dock: despierto mientras el profesor piensa o alguien trabaja,
 * dormido cuando todo está quieto o solo se espera tu permiso.
 */
/** Solo cambia el icono al pasar de reposo a trabajo o viceversa. */
export function createDockIndicator(show: (active: boolean) => void) {
  let previous: boolean | undefined;
  return (teacherTurns: number, running: string[], asking: (id: string) => boolean) => {
    const active = teacherTurns > 0 || running.some((id) => !asking(id));
    if (active === previous) return;
    show(active);
    previous = active;
  };
}
