import { expect, it, vi } from 'vitest';
import { createDockIndicator } from './dock';

it('duerme al arrancar y tras el último turno, aunque se solapen profesor y alumnos', () => {
  const show = vi.fn();
  const update = createDockIndicator(show);
  const asking = () => false;
  update(0, [], asking);
  update(0, ['A'], asking);
  update(0, ['A', 'B'], asking);
  update(1, ['B'], asking);
  update(1, [], asking);
  update(0, [], asking);
  expect(show.mock.calls).toEqual([[false], [true], [false]]);
});

it('duerme si todos esperan permiso y despierta al reanudarse una tarea', () => {
  const show = vi.fn();
  const update = createDockIndicator(show);
  const waiting = new Set(['A']);
  const refresh = () => update(0, ['A', 'B'], (id) => waiting.has(id));
  refresh();
  waiting.add('B');
  refresh();
  waiting.delete('A');
  refresh();
  expect(show.mock.calls).toEqual([[true], [false], [true]]);
});
