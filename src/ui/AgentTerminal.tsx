import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { z } from 'zod';
import { desktopBridge } from '../desktop';
import styles from './StudentTranscript.module.css';
import { t } from '../i18n';

const s = t.transcript;

const DataSchema = z.object({ id: z.string(), data: z.string() });
const ExitSchema = z.object({ id: z.string() });

/**
 * La terminal de un alumno o del profesor: una shell real de tu Mac. La del
 * alumno se abre en la carpeta de su tarea; la del profesor (sin tarea), en tu
 * repositorio. La escribes tú, nunca el modelo. Sigue viva al cambiar de
 * vista: al volver se repinta con lo que mostraba.
 */
export function AgentTerminal({ id, taskId }: { id: string; taskId: string | null }) {
  const box = useRef<HTMLDivElement>(null);
  const [cwd, setCwd] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const [round, setRound] = useState(0);

  useEffect(() => {
    const bridge = desktopBridge();
    const host = box.current;
    if (!bridge || !host) return;
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: "'Geist Mono Variable', ui-monospace, monospace",
      fontSize: 13,
      theme: { background: '#0b0f0d', foreground: '#e9eee8', cursor: '#f4e07a' },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    fit.fit();

    let live = true;
    const offData = bridge.onTerminalData((raw) => {
      const message = DataSchema.safeParse(raw);
      if (message.success && message.data.id === id) term.write(message.data.data);
    });
    const offExit = bridge.onTerminalExit((raw) => {
      const message = ExitSchema.safeParse(raw);
      if (message.success && message.data.id === id && live) setEnded(true);
    });
    // Al repintar lo que ya mostraba, xterm contesta otra vez a las preguntas
    // que la shell hizo entonces (su color de fondo, qué terminal es): esas
    // respuestas no se mandan, o aparecerían escritas en la línea de órdenes.
    let replaying = false;
    const typing = term.onData((data) => {
      if (!replaying) void bridge.writeTerminal(id, data);
    });
    const resizing = term.onResize(({ cols, rows }) => void bridge.resizeTerminal(id, cols, rows));
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(host);

    bridge
      .openTerminal({ id, taskId, cols: term.cols, rows: term.rows })
      .then(({ replay, cwd: folder }) => {
        if (!live) return;
        if (replay) {
          replaying = true;
          term.write(replay, () => {
            replaying = false;
          });
        }
        setCwd(folder);
        setError(null);
        setEnded(false);
        term.focus();
      })
      .catch((failure: unknown) => {
        if (live) setError(failure instanceof Error ? failure.message : String(failure));
      });

    // Al salir de la vista la shell sigue viva; solo se suelta la pantalla.
    return () => {
      live = false;
      observer.disconnect();
      typing.dispose();
      resizing.dispose();
      offData();
      offExit();
      term.dispose();
    };
  }, [id, taskId, round]);

  return (
    <div className={styles.terminal} data-testid="terminal">
      <p className={styles.terminalBar}>
        <span title={cwd ?? undefined}>{cwd ? s.terminalIn(cwd) : s.terminalOpening}</span>
        {ended && (
          <button type="button" onClick={() => setRound((n) => n + 1)}>
            {s.terminalRestart}
          </button>
        )}
      </p>
      {error && (
        <p className={styles.terminalError} role="alert">
          {error}
        </p>
      )}
      <div ref={box} className={styles.terminalScreen} />
    </div>
  );
}
