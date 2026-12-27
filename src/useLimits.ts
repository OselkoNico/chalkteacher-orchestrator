import { useEffect, useState } from 'react';
import { LimitsSnapshotSchema, NO_LIMITS, type LimitsSnapshot } from './core/limits';
import { desktopBridge } from './desktop';

export interface LimitsView {
  /** Si la app puede leer límites (solo en la app de escritorio). */
  available: boolean;
  snapshot: LimitsSnapshot;
  /** La hora con la que se decide si una ventana ya se reinició. */
  now: number;
}

/**
 * Los límites de 5 horas y semanales que cuenta el proceso principal. Llegan
 * cuando cambian; aquí solo se validan y se pasa el reloj para que una
 * ventana que ya se reinició deje de enseñar un número viejo. `onChange` (que
 * no cambie entre repintados) se los pasa al motor, que los mira al repartir.
 */
export function useLimits(onChange: (snapshot: LimitsSnapshot) => void): LimitsView {
  const bridge = desktopBridge();
  const [snapshot, setSnapshot] = useState<LimitsSnapshot>(NO_LIMITS);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!bridge) return;
    let alive = true;
    const take = (raw: unknown) => {
      const parsed = LimitsSnapshotSchema.safeParse(raw);
      if (!alive || !parsed.success) return;
      setSnapshot(parsed.data);
      onChange(parsed.data);
    };
    const stop = bridge.onLimits(take);
    bridge.getLimits().then(take, () => undefined);
    return () => {
      alive = false;
      stop();
    };
  }, [bridge, onChange]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  return { available: bridge !== undefined, snapshot, now };
}
