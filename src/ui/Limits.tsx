import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  currentWindow,
  formatReset,
  limitLevel,
  type LimitWindow,
  type LimitsSnapshot,
} from '../core/limits';
import { REAL_PROVIDERS, type RealProvider } from '../core/live';
import type { Provider } from '../core/types';
import styles from './Limits.module.css';

/** De dónde sale el dato de cada IA, para explicarlo cuando no lo hay. */
export const LIMIT_SOURCES: Record<RealProvider, string> = {
  codex:
    'Codex lo apunta en sus sesiones guardadas (~/.codex/sessions) cada vez que trabaja, aquí o en tu terminal.',
  claude:
    'Claude Code lo cuenta cada vez que trabaja un alumno o el profesor de Claude; la app guarda lo último que dijo.',
};

/** «hace 3 min», «hace 2 h», «hace 2 días». */
export function ago(at: number, now: number): string {
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 1) return 'ahora mismo';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `hace ${hours} h`;
  return `hace ${Math.round(hours / 24)} días`;
}

interface Props {
  snapshot: LimitsSnapshot;
  now: number;
  providers: Provider[];
}

/**
 * En la barra de abajo, como en Orca: cuánto llevas del límite de 5 horas de
 * cada IA. Al pulsar una se despliega también el semanal, con su reinicio.
 * Avisa al 80 % y al 95 %.
 */
export function LimitChips({ snapshot, now, providers }: Props) {
  const [open, setOpen] = useState<RealProvider | null>(null);
  const box = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (
        event instanceof KeyboardEvent
          ? event.key === 'Escape'
          : !box.current?.contains(event.target as Node)
      )
        setOpen(null);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  const rows = REAL_PROVIDERS.map((id) => ({
    id,
    provider: providers.find((p) => p.id === id),
  })).filter((row) => row.provider);
  if (rows.length === 0) return null;

  return (
    <span className={styles.chips} ref={box} data-testid="limites">
      {rows.map(({ id, provider }) => {
        const limits = snapshot[id];
        const fiveHour = currentWindow(limits?.fiveHour ?? null, now);
        const weekly = currentWindow(limits?.weekly ?? null, now);
        const level = fiveHour ? limitLevel(fiveHour.usedPercent) : null;
        const weekLevel = weekly ? limitLevel(weekly.usedPercent) : null;
        const worst =
          level === 'alto' || weekLevel === 'alto'
            ? 'alto'
            : level === 'aviso' || weekLevel === 'aviso'
              ? 'aviso'
              : 'ok';
        const name = provider?.name ?? id;
        return (
          <span key={id} className={styles.chipBox}>
            <button
              type="button"
              className={styles.chip}
              data-level={worst}
              data-testid={`limite-${id}`}
              aria-expanded={open === id}
              title={`Límite de 5 horas de ${name}. Pulsa para ver el semanal.`}
              onClick={() => setOpen(open === id ? null : id)}
              style={{ '--color': provider?.color ?? 'var(--tiza)' } as CSSProperties}
            >
              <i className={styles.dot} aria-hidden="true" />
              {name} 5 h{' '}
              {fiveHour ? (
                <>
                  {worst !== 'ok' && '⚠ '}
                  {Math.round(fiveHour.usedPercent)} %
                  <span className={styles.mini} aria-hidden="true">
                    <i style={{ width: `${Math.min(100, fiveHour.usedPercent)}%` }} />
                  </span>
                  {/* Solo con la ventana grande: la hora de reinicio ahí mismo. */}
                  <span className={styles.wide}>
                    reinicia {formatReset(fiveHour.resetsAt, now)}
                  </span>
                </>
              ) : (
                <span className={styles.none}>sin dato</span>
              )}
            </button>
            {open === id && (
              <span
                className={styles.popover}
                role="dialog"
                aria-label={`Límites de ${name}`}
                data-testid={`semana-${id}`}
              >
                <strong>{name}</strong>
                <LimitLine label="5 horas" window={fiveHour} now={now} color={provider?.color} />
                <LimitLine label="Semana" window={weekly} now={now} color={provider?.color} />
                <small>
                  {limits ? `Dato de ${ago(limits.seenAt, now)}. ` : 'Aún sin dato. '}
                  {LIMIT_SOURCES[id]}
                </small>
              </span>
            )}
          </span>
        );
      })}
    </span>
  );
}

export function LimitLine({
  label,
  window,
  now,
  color,
}: {
  label: string;
  window: LimitWindow | null;
  now: number;
  color?: string | undefined;
}) {
  if (!window) {
    return (
      <span className={styles.line}>
        <span className={styles.name}>{label}</span>
        <span className={styles.bar} />
        <em className={styles.none}>sin dato</em>
        <small className={styles.reset}>&nbsp;</small>
      </span>
    );
  }
  const level = limitLevel(window.usedPercent);
  return (
    <span className={styles.line} data-level={level}>
      <span className={styles.name}>{label}</span>
      <span className={styles.bar}>
        <i
          style={
            {
              width: `${Math.min(100, window.usedPercent)}%`,
              '--color': color ?? 'var(--tiza)',
            } as CSSProperties
          }
        />
      </span>
      <em>
        {level !== 'ok' && <span aria-label="Aviso">⚠ </span>}
        {Math.round(window.usedPercent)} %
      </em>
      <small className={styles.reset}>reinicia {formatReset(window.resetsAt, now)}</small>
    </span>
  );
}
