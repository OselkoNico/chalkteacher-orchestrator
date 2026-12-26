import type { NoticeKind } from './notices';

export const desktopEvents = [
  'permiso',
  'revision',
  'fallo',
  'denegado',
  'interrumpida',
] as const satisfies readonly NoticeKind[];

/** Lo que te necesita para seguir viene encendido; lo demás lo enciendes tú. */
const ON_BY_DEFAULT: readonly NoticeKind[] = ['permiso', 'revision'];

/** Si ese aviso de escritorio está encendido: lo que elegiste o, sin elegir, su valor de serie. */
export function desktopEventOn(storage: Pick<Storage, 'getItem'>, event: NoticeKind): boolean {
  const chosen = storage.getItem('notify:' + event);
  return chosen === null ? ON_BY_DEFAULT.includes(event) : chosen === '1';
}

export function quietSettings(storage: Pick<Storage, 'getItem'>) {
  const read = (key: string, fallback: number) => {
    const raw = storage.getItem(key);
    return raw && /^([01]?\d|2[0-3])$/.test(raw) ? Number(raw) : fallback;
  };
  const preference = storage.getItem('quiet:enabled');
  // Solo cuenta un aviso encendido a mano: los que vienen de serie no silencian a nadie.
  const legacy =
    desktopEvents.some((x) => storage.getItem('notify:' + x) === '1') ||
    [0, 1].some((i) => storage.getItem('quiet:' + i) !== null);
  return {
    enabled: preference === null ? legacy : preference === '1',
    start: read('quiet:0', 22),
    end: read('quiet:1', 8),
  };
}
export function quietAt({ enabled, start, end }: ReturnType<typeof quietSettings>, hour: number) {
  return enabled && (start > end ? hour >= start || hour < end : hour >= start && hour < end);
}
