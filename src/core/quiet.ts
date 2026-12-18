export const desktopEvents = ['permiso', 'revision', 'fallo', 'denegado', 'interrumpida'];
export function quietSettings(storage: Pick<Storage, 'getItem'>) {
  const read = (key: string, fallback: number) => {
    const raw = storage.getItem(key);
    return raw && /^([01]?\d|2[0-3])$/.test(raw) ? Number(raw) : fallback;
  };
  const preference = storage.getItem('quiet:enabled');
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
