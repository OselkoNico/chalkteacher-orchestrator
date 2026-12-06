import { useCallback, useState, type KeyboardEvent, type PointerEvent } from 'react';
import styles from './Resizer.module.css';

/** Anchos de las columnas laterales, en píxeles. */
export interface ColumnWidths {
  rail: number;
  panel: number;
}

export const DEFAULT_WIDTHS: ColumnWidths = { rail: 264, panel: 316 };
/** Por debajo de estos mínimos la pizarra en miniatura y los mandos ya no caben. */
const LIMITS = { rail: [236, 480], panel: [280, 760] } as const;
const STORAGE_KEY = 'chalk:anchos';

function clamp(side: keyof ColumnWidths, value: number): number {
  const [min, max] = LIMITS[side];
  return Math.round(Math.min(max, Math.max(min, value)));
}

function readWidths(): ColumnWidths {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (typeof saved !== 'object' || saved === null) return DEFAULT_WIDTHS;
    const { rail, panel } = saved as Record<string, unknown>;
    return {
      rail: typeof rail === 'number' ? clamp('rail', rail) : DEFAULT_WIDTHS.rail,
      panel: typeof panel === 'number' ? clamp('panel', panel) : DEFAULT_WIDTHS.panel,
    };
  } catch {
    return DEFAULT_WIDTHS;
  }
}

/** Los anchos de las columnas, guardados entre sesiones en este equipo. */
export function useColumnWidths() {
  const [widths, setWidths] = useState<ColumnWidths>(readWidths);
  const resize = useCallback((side: keyof ColumnWidths, value: number) => {
    setWidths((current) => {
      const next = { ...current, [side]: clamp(side, value) };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Sin almacenamiento, el ancho dura lo que la ventana.
      }
      return next;
    });
  }, []);
  return { widths, resize };
}

/**
 * El borde de una columna lateral: se arrastra para ensancharla o estrecharla,
 * con las flechas del teclado si tiene el foco, y doble clic la deja como era.
 */
export function Resizer({
  side,
  label,
  widths,
  onResize,
}: {
  side: keyof ColumnWidths;
  label: string;
  widths: ColumnWidths;
  onResize: (side: keyof ColumnWidths, value: number) => void;
}) {
  // La barra lateral crece hacia la derecha; el panel, hacia la izquierda.
  const direction = side === 'rail' ? 1 : -1;
  const width = widths[side];

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const startX = event.clientX;
    const startWidth = width;
    handle.setPointerCapture(event.pointerId);
    document.body.dataset['resizing'] = 'true';
    const move = (e: globalThis.PointerEvent) =>
      onResize(side, startWidth + (e.clientX - startX) * direction);
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      delete document.body.dataset['resizing'];
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 48 : 16;
    if (event.key === 'ArrowLeft') onResize(side, width - step * direction);
    else if (event.key === 'ArrowRight') onResize(side, width + step * direction);
    else if (event.key === 'Home') onResize(side, LIMITS[side][0]);
    else if (event.key === 'End') onResize(side, LIMITS[side][1]);
    else return;
    event.preventDefault();
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={LIMITS[side][0]}
      aria-valuemax={LIMITS[side][1]}
      aria-valuenow={width}
      tabIndex={0}
      className={styles.resizer}
      data-testid={`ancho-${side}`}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={() => onResize(side, DEFAULT_WIDTHS[side])}
      title="Arrastra para cambiar el ancho · doble clic para volver al de siempre"
    />
  );
}
