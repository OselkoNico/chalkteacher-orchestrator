import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { z } from 'zod';
import { desktopBridge } from '../desktop';
import styles from './TeacherTerminal.module.css';
import { t } from '../i18n';

const s = t.transcript;

const DataSchema = z.object({ data: z.string() });
const ExitSchema = z.object({});

/**
 * La terminal del profesor: una shell real de tu Mac en tu repositorio, para
 * arrancar lo que quieras sin salir de la app. La escribes tú, nunca el
 * modelo. Sigue viva al cambiar de vista: al volver se repinta igual.
 */
export function TeacherTerminal() {
  const box = useRef<HTMLDivElement>(null);
  const [cwd, setCwd] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const [round, setRound] = useState(0);

  useEffect(() => {
    const bridge = desktopBridge();
    const host = box.current;
    if (!bridge || !host) return;
    const root = document.documentElement;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const blinking = () => !reduced.matches && !root.classList.contains('reduced');
    const theme = () =>
      root.classList.contains('light')
        ? { background: '#f7faf7', foreground: '#14281d', cursor: '#835900' }
        : { background: '#101413', foreground: '#e9eee8', cursor: '#f4e07a' };
    const term = new Terminal({
      cursorBlink: blinking(),
      fontFamily: "'Geist Mono Variable', ui-monospace, monospace",
      fontSize: 13,
      theme: theme(),
    });
    const adapt = () => {
      term.options.theme = theme();
      term.options.cursorBlink = blinking();
    };
    const changes = new MutationObserver(adapt);
    changes.observe(root, { attributes: true, attributeFilter: ['class'] });
    reduced.addEventListener('change', adapt);
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    fit.fit();

    let live = true;
    const offData = bridge.onTerminalData((raw) => {
      const message = DataSchema.safeParse(raw);
      if (message.success) term.write(message.data.data);
    });
    const offExit = bridge.onTerminalExit((raw) => {
      const message = ExitSchema.safeParse(raw);
      if (message.success && live) setEnded(true);
    });
    // Al repintar lo que ya mostraba, xterm contesta otra vez a las preguntas
    // que la shell hizo entonces (su color de fondo, qué terminal es): esas
    // respuestas no se mandan, o aparecerían escritas en la línea de órdenes.
    let replaying = false;
    const typing = term.onData((data) => {
      if (!replaying) void bridge.writeTerminal(data);
    });
    const resizing = term.onResize(({ cols, rows }) => void bridge.resizeTerminal(cols, rows));
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(host);

    bridge
      .openTerminal({ cols: term.cols, rows: term.rows })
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
      changes.disconnect();
      reduced.removeEventListener('change', adapt);
      observer.disconnect();
      typing.dispose();
      resizing.dispose();
      offData();
      offExit();
      term.dispose();
    };
  }, [round]);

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
