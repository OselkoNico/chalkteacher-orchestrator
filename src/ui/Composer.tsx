import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import styles from './Composer.module.css';
import { t } from '../i18n';
import { desktopBridge } from '../desktop';
import { insertDictation, MAX_RECORDING_SECONDS } from '../core/dictation';
import { startRecording, type Recording } from '../recorder';
import { useDictation } from '../useDictation';
import { isMac } from './platform';
import { matchingCommands, type SlashEntry } from '../core/slashCommands';

/** Sin saber aún qué dictado hay: el de macOS, solo en la app de escritorio del Mac. */
function macFallback(): boolean {
  return desktopBridge() !== undefined && isMac();
}

type Phase = 'idle' | 'recording' | 'transcribing';

interface Props {
  attachment?: string;
  clearAttachment?: () => void;
  label: string;
  placeholder: string;
  onSend: (text: string) => void;
  /** Los comandos con barra que se ofrecen al escribir «/» (solo en el chat del profesor). */
  commands?: readonly SlashEntry[];
  /** Lo que va encima de la caja: sugerencias o la tarea a medio preparar. */
  children?: ReactNode;
}

/** La caja para escribir a un agente. Intro envía; Mayúsculas + Intro, salto de línea. */
export function Composer({
  attachment,
  clearAttachment,
  label,
  placeholder,
  onSend,
  commands,
  children,
}: Props) {
  const [text, setText] = useState('');
  useEffect(() => {
    if (!commands) return;
    const fill = (e: Event) => {
      if (e instanceof CustomEvent && typeof e.detail === 'string') {
        setText(e.detail);
        box.current?.focus();
      }
    };
    window.addEventListener('chalk-example', fill);
    return () => window.removeEventListener('chalk-example', fill);
  }, [commands]);
  /** La lista de comandos: cuál está marcado y si la has cerrado con Esc. */
  const [picked, setPicked] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const matches = commands && dismissed !== text ? matchingCommands(text, commands) : [];
  const open = matches.length > 0;
  const marked = Math.min(picked, matches.length - 1);
  const box = useRef<HTMLTextAreaElement>(null);
  const { status } = useDictation();
  const [fallback] = useState(macFallback);
  const engine = status ? status.engine : fallback ? 'mac' : null;
  const [phase, setPhase] = useState<Phase>('idle');
  const [seconds, setSeconds] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const recording = useRef<Recording | null>(null);
  /** Las barras de voz: se mueven tocando su estilo, sin repintar la caja en cada fotograma. */
  const bars = useRef<HTMLSpanElement>(null);
  const smooth = useRef(0);
  /** Dónde estaba el cursor al empezar a grabar: ahí va lo dictado. */
  const cursor = useRef<{ start: number; end: number }>({ start: 0, end: 0 });

  // Al cerrar la caja con el micro abierto, se suelta el micro.
  useEffect(() => () => recording.current?.cancel(), []);

  // El contador mientras grabas; a los 5 minutos para solo.
  useEffect(() => {
    if (phase === 'idle') return;
    // Grabando: cuánto llevas. Transcribiendo: cuánto lleva Whisper, para que veas que sigue.
    const started = Date.now();
    const timer = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - started) / 1000);
      setSeconds(elapsed);
      if (phase === 'recording' && elapsed >= MAX_RECORDING_SECONDS) void finish();
    }, 250);
    return () => window.clearInterval(timer);
  }, [phase]);

  async function begin() {
    const bridge = desktopBridge();
    if (!bridge) return;
    setProblem(null);
    const element = box.current;
    cursor.current = {
      start: element?.selectionStart ?? text.length,
      end: element?.selectionEnd ?? text.length,
    };
    try {
      if (!(await bridge.microphoneAccess())) {
        setProblem(t.composer.micDenied(isMac()));
        return;
      }
      recording.current = await startRecording((level) => {
        // Sube rápido y baja despacio, como un vúmetro.
        smooth.current = Math.max(level, smooth.current * 0.85);
        bars.current?.style.setProperty('--nivel', smooth.current.toFixed(3));
      });
      smooth.current = 0;
      setSeconds(0);
      setPhase('recording');
    } catch {
      setProblem(t.composer.micDenied(isMac()));
    }
  }

  async function finish() {
    const current = recording.current;
    const bridge = desktopBridge();
    if (!current || !bridge) return;
    recording.current = null;
    setSeconds(0);
    setPhase('transcribing');
    try {
      const result = await bridge.transcribe(await current.stop());
      if (!result.ok) {
        setProblem(t.composer.transcribeFailed[result.reason](result.detail ?? ''));
        return;
      }
      const dictated = result.text;
      if (!dictated) {
        setProblem(t.composer.heardNothing);
        return;
      }
      setText((before) => {
        const { start, end } = cursor.current;
        const next = insertDictation(before, dictated, start, end);
        window.requestAnimationFrame(() => {
          box.current?.focus();
          box.current?.setSelectionRange(next.cursor, next.cursor);
        });
        return next.text;
      });
    } catch {
      setProblem(t.composer.micDenied(isMac()));
    } finally {
      setPhase('idle');
    }
  }

  function cancel() {
    recording.current?.cancel();
    recording.current = null;
    setPhase('idle');
  }

  /** El dictado del Mac escribe donde está el foco: primero la caja, luego que empiece. */
  function dictate() {
    if (engine === 'whisper') {
      if (phase === 'idle') void begin();
      else if (phase === 'recording') void finish();
      return;
    }
    box.current?.focus();
    void desktopBridge()
      ?.startDictation()
      .catch(() => false);
  }

  function submit(event: { preventDefault: () => void }) {
    event.preventDefault();
    if (text.trim() === '') return;
    onSend(attachment ? text + '\n\n' + attachment : text);
    clearAttachment?.();
    setText('');
  }

  /**
   * Elegir un comando de la lista. Si no admite nada detrás, va ya (como en el
   * CLI); si admite algo, se queda escrito para que lo completes.
   */
  function choose(entry: SlashEntry, run: boolean) {
    setPicked(0);
    if (run && !entry.takesArgs) {
      onSend(`/${entry.name}`);
      setText('');
      return;
    }
    setText(`/${entry.name} `);
    box.current?.focus();
  }

  /** Flechas, Tab, Intro y Esc mueven la lista mientras está abierta. */
  function onListKey(e: KeyboardEvent<HTMLTextAreaElement>): boolean {
    if (!open) return false;
    const entry = matches[marked];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setPicked((marked + step + matches.length) % matches.length);
      return true;
    }
    if (entry && (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey))) {
      e.preventDefault();
      choose(entry, e.key === 'Enter');
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setDismissed(text);
      return true;
    }
    return false;
  }

  return (
    <div className={styles.dock}>
      {children}
      {attachment && (
        <details className="tools">
          <summary>
            {t.attachment} · {attachment.split('\n')[0]} · {attachment.length} {t.characters}
          </summary>
          <button type="button" onClick={clearAttachment}>
            × {t.cancelAction}
          </button>
          <pre style={{ maxHeight: 100, overflow: 'auto' }}>{attachment}</pre>
        </details>
      )}
      <form className={styles.composer} onSubmit={submit}>
        {open && (
          <ul
            id="comandos"
            className={styles.commands}
            role="listbox"
            aria-label={t.slash.listLabel}
            data-testid="comandos"
          >
            {matches.map((entry, i) => (
              <li
                key={entry.name}
                id={`comando-${entry.name}`}
                role="option"
                aria-selected={i === marked}
                onMouseEnter={() => setPicked(i)}
                onMouseDown={(e) => {
                  // Sin perder el foco de la caja.
                  e.preventDefault();
                  choose(entry, true);
                }}
              >
                <span className={styles.commandName}>
                  /{entry.name}
                  {entry.args && <em> {entry.args}</em>}
                </span>
                <span className={styles.commandText}>{entry.description}</span>
              </li>
            ))}
          </ul>
        )}
        <textarea
          ref={box}
          aria-label={label}
          placeholder={placeholder}
          value={text}
          rows={2}
          maxLength={2000}
          role={commands ? 'combobox' : undefined}
          aria-expanded={commands ? open : undefined}
          aria-controls={open ? 'comandos' : undefined}
          aria-autocomplete={commands ? 'list' : undefined}
          aria-activedescendant={open ? `comando-${matches[marked]?.name ?? ''}` : undefined}
          onChange={(e) => {
            setText(e.target.value);
            setPicked(0);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || onListKey(e)) return;
            if (e.key === 'Escape' && phase === 'recording') {
              e.preventDefault();
              cancel();
            } else if (e.key === 'Enter' && !e.shiftKey) submit(e);
          }}
        />
        <div className={styles.tools}>
          {phase === 'recording' && (
            <span ref={bars} className={styles.voice} aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
              <i />
            </span>
          )}
          <span
            className={styles.hint}
            data-phase={phase}
            role={problem ? 'alert' : phase === 'transcribing' ? 'status' : undefined}
          >
            {phase === 'recording'
              ? t.composer.recording(formatSeconds(seconds))
              : phase === 'transcribing'
                ? t.composer.transcribing(formatSeconds(seconds))
                : (problem ?? t.composer.hint)}
          </span>
          {engine && (
            <button
              type="button"
              className={styles.mic}
              data-phase={phase}
              aria-label={
                phase === 'recording'
                  ? t.composer.stopDictation
                  : engine === 'whisper'
                    ? t.composer.dictateWhisper
                    : t.composer.dictate
              }
              aria-pressed={engine === 'whisper' ? phase === 'recording' : undefined}
              title={
                phase === 'recording'
                  ? t.composer.stopDictationHint
                  : engine === 'whisper'
                    ? t.composer.dictateWhisperHint
                    : t.composer.dictateHint
              }
              disabled={phase === 'transcribing'}
              aria-busy={phase === 'transcribing'}
              onClick={dictate}
            >
              {phase === 'transcribing' ? (
                <span className={styles.spinner} aria-hidden="true" />
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="9" y="3" width="6" height="11" rx="3" />
                  <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
                </svg>
              )}
            </button>
          )}
          <button
            type="submit"
            className={styles.send}
            aria-label={t.composer.send}
            title={t.composer.send}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M12 19V5M5 12l7-7 7 7" />
            </svg>
          </button>
        </div>
      </form>
    </div>
  );
}

function formatSeconds(total: number): string {
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
