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
import { t } from '../i18n';

/** De dónde sale el dato de cada IA, para explicarlo cuando no lo hay. */
export const LIMIT_SOURCES: Record<RealProvider, string> = t.limits.sources;

const s = t.limits;

/** «hace 3 min», «hace 2 h», «hace 2 días». */
export function ago(at: number, now: number): string {
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 1) return s.justNow;
  if (minutes < 60) return s.minutesAgo(minutes);
  const hours = Math.round(minutes / 60);
  if (hours < 48) return s.hoursAgo(hours);
  return s.daysAgo(Math.round(hours / 24));
}

interface Props {
  snapshot: LimitsSnapshot;
  now: number;
  providers: Provider[];
}

/**
 * En la barra de abajo: cuánto llevas del límite de 5 horas de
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
              className={`${styles.chip} ia`}
              data-level={worst}
              data-testid={`limite-${id}`}
              aria-expanded={open === id}
              title={s.chipHint(name)}
              onClick={() => setOpen(open === id ? null : id)}
              style={{ '--ia': provider?.color ?? 'var(--tiza)' } as CSSProperties}
            >
              <i className={styles.dot} aria-hidden="true" />
              {name} {s.fiveHourShort}{' '}
              {fiveHour ? (
                <>
                  {worst !== 'ok' && '⚠ '}
                  {Math.round(fiveHour.usedPercent)} %
                  <span className={styles.mini} aria-hidden="true">
                    <i style={{ width: `${Math.min(100, fiveHour.usedPercent)}%` }} />
                  </span>
                </>
              ) : (
                <span className={styles.none}>{s.noData}</span>
              )}
            </button>
            {open === id && (
              <span
                className={styles.popover}
                role="dialog"
                aria-label={s.popoverLabel(name)}
                data-testid={`semana-${id}`}
              >
                <strong>{name}</strong>
                <LimitLine
                  label={s.fiveHours}
                  window={fiveHour}
                  now={now}
                  color={provider?.color}
                />
                <LimitLine label={s.week} window={weekly} now={now} color={provider?.color} />
                <small>
                  {limits ? s.dataFrom(ago(limits.seenAt, now)) : s.noDataYet}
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
        <em className={styles.none}>{s.noData}</em>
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
          className="ia"
          style={
            {
              width: `${Math.min(100, window.usedPercent)}%`,
              '--ia': color ?? 'var(--tiza)',
            } as CSSProperties
          }
        />
      </span>
      <em>
        {level !== 'ok' && <span aria-label={s.warning}>⚠ </span>}
        {Math.round(window.usedPercent)} %
      </em>
      <small className={styles.reset}>{s.resets(formatReset(window.resetsAt, now))}</small>
    </span>
  );
}
