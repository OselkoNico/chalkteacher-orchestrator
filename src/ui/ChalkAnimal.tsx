import type { ReactNode } from 'react';
import type { TeacherAnimal } from '../core/teacherBrain';
import { Owl } from './Owl';

/** Los ojos de tiza amarilla, como los del búho. */
function Eyes({ y, left, right }: { y: number; left: number; right: number }) {
  return (
    <>
      <circle cx={left} cy={y} r="1.1" fill="var(--tiza-amarilla)" stroke="none" />
      <circle cx={right} cy={y} r="1.1" fill="var(--tiza-amarilla)" stroke="none" />
    </>
  );
}

const DRAWINGS: Record<Exclude<TeacherAnimal, 'buho'>, ReactNode> = {
  leon: (
    <>
      {/* La melena: trazos cortos alrededor de la cara. */}
      <path d="M16 3.5v2.5M24.8 7.2l-1.8 1.8M28.5 16H26M24.8 24.8 23 23M7.2 7.2 9 9M3.5 16H6M7.2 24.8 9 23M16 28.5V26" />
      <path d="M10.5 5.2 11.6 7.5M21.5 5.2l-1.1 2.3M26.8 10.5l-2.3 1.1M5.2 10.5l2.3 1.1M26.8 21.5l-2.3-1.1M5.2 21.5l2.3-1.1" />
      <circle cx="16" cy="16" r="8.5" />
      <Eyes y={14} left={13} right={19} />
      <path d="m14.6 18 1.4 1.4 1.4-1.4M16 19.4v1.4" />
    </>
  ),
  oso: (
    <>
      <circle cx="8.5" cy="8.5" r="3.3" />
      <circle cx="23.5" cy="8.5" r="3.3" />
      <circle cx="16" cy="17" r="10" />
      <ellipse cx="16" cy="21" rx="3.8" ry="2.8" />
      <Eyes y={15} left={12} right={20} />
      <circle cx="16" cy="20" r="0.9" fill="var(--tiza)" stroke="none" />
    </>
  ),
  lobo: (
    <>
      <path d="M7 4.5 12 12h8l5-7.5-1.2 12c0 6-3.8 10-7.8 12.5-4-2.5-7.8-6.5-7.8-12.5z" />
      <path d="M9.5 9.5 11 12M22.5 9.5 21 12" />
      <Eyes y={16} left={12.5} right={19.5} />
      <path d="m14.6 22.5 1.4 1.5 1.4-1.5" />
    </>
  ),
  elefante: (
    <>
      <path d="M10 8.5C4.5 6.5 2.5 15.5 6.5 19.5c1.4 1.4 3 1.6 4.3 1.1" />
      <path d="M22 8.5c5.5-2 7.5 7 3.5 11-1.4 1.4-3 1.6-4.3 1.1" />
      <circle cx="16" cy="14" r="7.5" />
      <path d="M14.2 20.5c0 3.5.2 6.5 3 7.5 1 .3 1.8-.2 2-1" />
      <Eyes y={13} left={13} right={19} />
    </>
  ),
  pulpo: (
    <>
      <path d="M7.5 17c0-6.5 3.8-11 8.5-11s8.5 4.5 8.5 11z" />
      <path d="M9.5 17c-.8 4-2.8 6.5-4.5 8.5M13.5 17c0 4.2-.8 7.5-2.3 10M18.5 17c0 4.2.8 7.5 2.3 10M22.5 17c.8 4 2.8 6.5 4.5 8.5" />
      <Eyes y={12.5} left={13} right={19} />
    </>
  ),
  erizo: (
    <>
      <path d="M4.5 23c0-7.2 5-12.5 11.5-12.5 5.5 0 9.5 3.4 11.5 8.5l-3.5 4z" />
      <path d="m9 14-2.4-3.2M12.8 11.6l-1.1-4M17.2 10.6l.9-4M21.4 11.8l2.7-3.2M24.6 15l3.8-1.8" />
      <path d="M9 23v3M19 23v3" />
      <circle cx="22.5" cy="17.5" r="1.1" fill="var(--tiza-amarilla)" stroke="none" />
      <circle cx="27.3" cy="20" r="0.9" fill="var(--tiza)" stroke="none" />
    </>
  ),
};

/** Un profesor dibujado a tiza. El búho es el de siempre; el resto, con el mismo trazo. */
export function ChalkAnimal({ animal, size = 28 }: { animal: TeacherAnimal; size?: number }) {
  if (animal === 'buho') return <Owl size={size} />;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      stroke="var(--tiza)"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {DRAWINGS[animal]}
    </svg>
  );
}
