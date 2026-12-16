import { useCallback, useEffect, useState } from 'react';
import {
  DictationStatusSchema,
  type DictationSettings,
  type DictationStatus,
  type WhisperModelId,
} from './core/dictation';
import { desktopBridge } from './desktop';

/**
 * El estado del dictado (motor, whisper.cpp, modelos, descarga en curso), al
 * día con lo que avisa el proceso principal. Fuera de la app, null.
 */
export function useDictation() {
  const bridge = desktopBridge();
  const [status, setStatus] = useState<DictationStatus | null>(null);

  const accept = useCallback((raw: unknown) => {
    const parsed = DictationStatusSchema.safeParse(raw);
    if (parsed.success) setStatus(parsed.data);
  }, []);

  useEffect(() => {
    if (!bridge) return;
    let live = true;
    bridge.dictationStatus().then(
      (raw) => live && accept(raw),
      () => undefined,
    );
    const off = bridge.onDictation((raw) => live && accept(raw));
    return () => {
      live = false;
      off();
    };
  }, [bridge, accept]);

  const refresh = useCallback(
    () => bridge?.dictationStatus().then(accept, () => undefined),
    [bridge, accept],
  );
  const save = useCallback(
    (settings: DictationSettings) => bridge?.saveDictation(settings).then(accept, () => undefined),
    [bridge, accept],
  );
  const download = useCallback(
    (model: WhisperModelId) => bridge?.downloadWhisperModel(model).then(accept, () => undefined),
    [bridge, accept],
  );
  const cancel = useCallback(() => void bridge?.cancelWhisperDownload(), [bridge]);
  const remove = useCallback(
    (model: WhisperModelId) => bridge?.removeWhisperModel(model).then(accept, () => undefined),
    [bridge, accept],
  );
  const install = useCallback(
    () => bridge?.installWhisper().then(accept, () => undefined),
    [bridge, accept],
  );

  return { status, refresh, save, download, cancel, remove, install };
}
