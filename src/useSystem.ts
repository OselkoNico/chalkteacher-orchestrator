import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { RealProviderSchema, SandboxSetupSchema, type RealProvider } from './core/live';
import {
  AwakeStateSchema,
  CliVersionsSchema,
  OpenPortSchema,
  type AwakeState,
  type CliUpdateResult,
  type CliVersions,
  type OpenPort,
} from './core/system';
import { desktopBridge } from './desktop';

/** Cada cuánto se miran los puertos mientras los tienes a la vista. */
export const PORTS_EVERY_MS = 4000;

/**
 * Los puertos abiertos por los alumnos y tu terminal, mirados cada pocos
 * segundos solo mientras `watching` (la lista está a la vista).
 */
export function usePorts(watching: boolean) {
  const bridge = desktopBridge();
  const [ports, setPorts] = useState<OpenPort[]>([]);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(
    () =>
      bridge
        ? bridge
            .listPorts()
            .catch(() => [])
            .then((raw) => {
              const found = z.array(OpenPortSchema).safeParse(raw);
              setPorts(found.success ? found.data : []);
            })
        : Promise.resolve(),
    [bridge],
  );

  useEffect(() => {
    if (!watching || !bridge) return;
    const first = window.setTimeout(() => void refresh(), 0);
    const timer = window.setInterval(() => void refresh(), PORTS_EVERY_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [watching, bridge, refresh]);

  const open = useCallback((port: number) => void bridge?.openPort(port), [bridge]);
  const stop = useCallback(
    async (pid: number) => {
      if (!bridge) return;
      const result = await bridge.stopPort(pid);
      setError(result.ok ? null : result.error);
      await refresh();
    },
    [bridge, refresh],
  );

  return { available: bridge !== undefined, ports, error, open, stop };
}

const VersionsSchema = z.record(RealProviderSchema, CliVersionsSchema);

/** Versiones de los CLI (instalada y última) y su actualización. */
export function useCliUpdates(onUpdated: () => void) {
  const bridge = desktopBridge();
  const [versions, setVersions] = useState<Partial<Record<RealProvider, CliVersions>> | null>(null);
  const [updating, setUpdating] = useState<RealProvider | null>(null);
  const [results, setResults] = useState<Partial<Record<RealProvider, CliUpdateResult>>>({});

  const check = useCallback(
    () =>
      bridge
        ? bridge
            .cliVersions()
            .catch(() => null)
            .then((raw) => {
              const found = VersionsSchema.safeParse(raw);
              setVersions(found.success ? found.data : {});
            })
        : Promise.resolve(),
    [bridge],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void check(), 0);
    return () => window.clearTimeout(timer);
  }, [check]);

  const update = useCallback(
    async (provider: RealProvider) => {
      if (!bridge) return;
      setUpdating(provider);
      const result = await bridge.updateCli(provider);
      setUpdating(null);
      setResults((all) => ({ ...all, [provider]: result }));
      onUpdated();
      await check();
    },
    [bridge, check, onUpdated],
  );

  return { available: bridge !== undefined, versions, updating, results, update };
}

/** En Windows, preparar el sandbox de Codex: una vez, con permiso de administrador. */
export function useSandboxSetup(onDone: () => void) {
  const bridge = desktopBridge();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = useCallback(async () => {
    if (!bridge) return;
    setWorking(true);
    setError(null);
    const result = SandboxSetupSchema.safeParse(await bridge.setupSandbox().catch(() => null)).data;
    setWorking(false);
    if (!result?.ok) setError(result?.output.split('\n').slice(-3).join(' ') ?? '');
    onDone();
  }, [bridge, onDone]);
  return { working, error, start };
}

/** El botón de la taza: si el Mac y la pantalla se mantienen despiertos, y cómo cambiarlo. */
export function useAwake() {
  const bridge = desktopBridge();
  const [awake, setAwakeState] = useState<AwakeState | null>(null);

  useEffect(() => {
    if (!bridge) return;
    let live = true;
    const take = (input: unknown) => {
      const parsed = AwakeStateSchema.safeParse(input);
      if (live && parsed.success) setAwakeState(parsed.data);
    };
    void bridge.getAwake().then(take);
    const off = bridge.onAwake(take);
    return () => {
      live = false;
      off();
    };
  }, [bridge]);

  const setAwake = useCallback(
    async (on: boolean) => {
      if (!bridge) return;
      setAwakeState(AwakeStateSchema.parse(await bridge.setAwake(on)));
    },
    [bridge],
  );

  return { awake, setAwake };
}
