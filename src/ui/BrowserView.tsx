import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  BrowserStateSchema,
  SelectionSchema,
  selectionLabel,
  selectionPrompt,
  type BrowserBounds,
  type BrowserState,
  type Selection,
} from '../core/browser';
import { desktopBridge } from '../desktop';
import { t } from '../i18n';
import styles from './BrowserView.module.css';

const s = t.browser;

/** La dirección que hay que abrir; cambia en cada clic aunque sea la misma. */
export interface BrowserTarget {
  url: string | null;
  at: number;
}

interface Props {
  target: BrowserTarget;
  /** Si se ve ahora: escondido, la página sigue cargada pero no tapa nada. */
  visible: boolean;
  split: boolean;
  onToggleSplit: () => void;
  onClose: () => void;
  /** null: el profesor no puede atender ahora (pensando o sin contratar). */
  onAsk: ((text: string) => void) | null;
  busy: boolean;
}

const EMPTY_STATE: BrowserState = {
  url: '',
  title: '',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  error: null,
};

/**
 * El navegador de la app en la columna central. La página la pinta el proceso
 * principal encima del hueco que deja este componente (no es un iframe): aquí
 * solo van la barra, lo que has señalado y tu petición al profesor.
 */
export function BrowserView({
  target,
  visible,
  split,
  onToggleSplit,
  onClose,
  onAsk,
  busy,
}: Props) {
  const bridge = desktopBridge()?.browser;
  const [page, setPage] = useState<BrowserState>(EMPTY_STATE);
  const [address, setAddress] = useState(target.url ?? '');
  const [picking, setPicking] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [request, setRequest] = useState('');
  const hole = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!bridge) return;
    return bridge.onState((raw) => {
      const parsed = BrowserStateSchema.safeParse(raw);
      if (!parsed.success) return;
      setPage(parsed.data);
      if (parsed.data.url) setAddress(parsed.data.url);
    });
  }, [bridge]);

  // Cada vez que te piden abrir una dirección (un puerto de Proyecto, por ejemplo).
  useEffect(() => {
    if (!bridge || !target.url) return;
    // La barra se pone al día cuando la página avisa de su dirección.
    void bridge.open(target.url);
  }, [bridge, target.url, target.at]);

  // La vista nativa sigue al hueco: se mueve y cambia de tamaño con él, y se esconde con él.
  useEffect(() => {
    const element = hole.current;
    if (!bridge || !element) return;
    if (!visible) {
      void bridge.setBounds(null);
      return;
    }
    let last = '';
    const report = () => {
      const box = element.getBoundingClientRect();
      const bounds: BrowserBounds = {
        x: Math.max(0, Math.round(box.left)),
        y: Math.max(0, Math.round(box.top)),
        width: Math.max(0, Math.round(box.width)),
        height: Math.max(0, Math.round(box.height)),
      };
      const key = JSON.stringify(bounds);
      if (key === last) return;
      last = key;
      void bridge.setBounds(bounds);
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    observer.observe(document.body);
    window.addEventListener('resize', report);
    // Las columnas de alrededor pueden moverlo sin cambiarle el tamaño.
    const timer = window.setInterval(report, 500);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', report);
      window.clearInterval(timer);
      void bridge.setBounds(null);
    };
  }, [bridge, visible]);

  if (!bridge) return null;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (address.trim()) void bridge?.open(address);
  }

  async function pick() {
    if (!bridge) return;
    if (picking) {
      void bridge.cancelPick();
      return;
    }
    setPicking(true);
    try {
      const raw = await bridge.pick();
      const parsed = SelectionSchema.nullable().safeParse(raw);
      if (parsed.success && parsed.data) setSelection(parsed.data);
    } finally {
      setPicking(false);
    }
  }

  function ask() {
    if (!selection || !onAsk || !request.trim()) return;
    onAsk(
      selectionPrompt(request, selection, {
        element: s.promptElement,
        area: s.promptArea,
        inside: s.promptInside,
      }),
    );
    setSelection(null);
    setRequest('');
  }

  const hasPage = page.url !== '';

  return (
    <section className={styles.view} aria-label={s.label} data-testid="navegador">
      <header className={styles.head}>
        <div className={styles.nav}>
          <IconButton
            label={s.back}
            disabled={!page.canGoBack}
            onClick={() => void bridge.go('atras')}
            path="M15 18l-6-6 6-6"
          />
          <IconButton
            label={s.forward}
            disabled={!page.canGoForward}
            onClick={() => void bridge.go('adelante')}
            path="M9 18l6-6-6-6"
          />
          <IconButton
            label={page.loading ? s.stop : s.reload}
            disabled={!hasPage}
            onClick={() => void bridge.go(page.loading ? 'parar' : 'recargar')}
            path={page.loading ? 'M6 6l12 12M18 6 6 18' : 'M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6'}
          />
        </div>
        <form className={styles.address} onSubmit={submit}>
          <input
            aria-label={s.address}
            placeholder={s.placeholder}
            value={address}
            spellCheck={false}
            onChange={(event) => setAddress(event.target.value)}
          />
        </form>
        <button
          type="button"
          className={picking ? `${styles.pick} ${styles.active}` : styles.pick}
          aria-pressed={picking}
          disabled={!hasPage || page.error !== null}
          onClick={() => void pick()}
          title={s.pickHint}
          data-testid="senalar"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M4 4l6 16 2.5-6.5L19 11z" />
          </svg>
          {picking ? s.cancelPick : s.pick}
        </button>
        <div className={styles.tools}>
          <IconButton
            label={s.outside}
            disabled={!hasPage}
            onClick={() => void bridge.openOutside()}
            path="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"
          />
          <IconButton
            label={split ? s.onlyBrowser : s.split}
            title={split ? s.onlyBrowser : s.splitHint}
            pressed={split}
            onClick={onToggleSplit}
            path="M12 4v16M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"
          />
          <IconButton
            label={s.close}
            onClick={() => {
              void bridge.close();
              onClose();
            }}
            path="M6 6l12 12M18 6 6 18"
          />
        </div>
      </header>

      {picking && (
        <p className={styles.bar} role="status">
          {s.picking}
        </p>
      )}
      {page.error && (
        <p className={`${styles.bar} ${styles.error}`} role="alert" data-testid="error-navegador">
          {page.error}
        </p>
      )}
      {selection && (
        <form
          className={styles.selection}
          data-testid="seleccion"
          onSubmit={(event) => {
            event.preventDefault();
            ask();
          }}
        >
          {selection.image && <img src={selection.image} alt={s.preview} className={styles.shot} />}
          <div className={styles.request}>
            <span className={styles.what}>
              {s.selection}: <code>{selectionLabel(selection, { area: s.areaLabel })}</code>
            </span>
            <textarea
              aria-label={s.requestLabel}
              placeholder={s.requestPlaceholder}
              value={request}
              rows={2}
              autoFocus
              onChange={(event) => setRequest(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  ask();
                }
              }}
            />
            <div className={styles.actions}>
              <button
                type="submit"
                className={styles.primary}
                disabled={!onAsk || !request.trim()}
                title={busy ? s.askBusy : undefined}
              >
                {busy ? s.askBusy : s.ask}
              </button>
              <button type="button" onClick={() => setSelection(null)}>
                {s.discard}
              </button>
            </div>
          </div>
        </form>
      )}

      <div className={styles.hole} ref={hole}>
        {!hasPage && !page.error && <p className={styles.empty}>{s.empty}</p>}
      </div>
    </section>
  );
}

function IconButton({
  label,
  title,
  path,
  onClick,
  disabled,
  pressed,
}: {
  label: string;
  title?: string;
  path: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      className={styles.icon}
      aria-label={label}
      title={title ?? label}
      disabled={disabled}
      aria-pressed={pressed}
      onClick={onClick}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d={path} />
      </svg>
    </button>
  );
}
