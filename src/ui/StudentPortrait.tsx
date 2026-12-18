import { useEffect, useRef, useState } from 'react';
import { Avatar } from './Avatar';
import styles from './StudentPortrait.module.css';

// Centros y radios en el lienzo del retrato, normalizados a 100 × 100.
const eyes: Record<string, [string, ...[number, number, number, number][]]> = {
  ajolote: ['#f29a83', [52, 46, 11, 10], [79, 44, 4, 7]],
  ardilla: ['#c8763a', [67, 44, 10, 9], [88, 42, 3, 6]],
  conejo: ['#d99d69', [58, 45, 10, 9], [80, 45, 3, 6]],
  koala: ['#948478', [61, 42, 10, 10], [87, 40, 4, 8]],
  nutria: ['#875332', [58, 36, 11, 10], [82, 32, 4, 6]],
  panda: ['#4b382d', [61, 40, 11, 10], [83, 37, 5, 8]],
  pinguino: ['#e8c99e', [56, 38, 12, 12], [84, 35, 4, 7]],
  rana: ['#94a340', [49, 25, 14, 14], [85, 20, 7, 11]],
  tortuga: ['#b9a44e', [61, 34, 13, 13], [91, 31, 4, 8]],
  zorro: ['#c7773d', [60, 46, 10, 11], [81, 45, 3, 7]],
  camaleon: ['#afac48', [62, 34, 13, 12], [87, 29, 4, 6]],
  capibara: ['#b88055', [53, 34, 12, 12]],
  castor: ['#b2794f', [58, 35, 10, 10], [83, 33, 4, 7]],
  ciervo: ['#c68150', [59, 44, 11, 10], [82, 40, 4, 7]],
  foca: ['#cab69d', [59, 34, 10, 10], [79, 31, 4, 6]],
  gato: ['#3c3431', [55, 43, 13, 12], [81, 40, 5, 8]],
  lemur: ['#624937', [62, 40, 11, 10], [85, 38, 4, 8]],
  mapache: ['#52463e', [61, 45, 11, 10], [84, 42, 4, 8]],
  'panda-rojo': ['#af5030', [62, 40, 11, 10], [85, 37, 4, 7]],
  suricata: ['#70462d', [56, 33, 13, 12], [82, 30, 5, 8]],
};
function Gesture({ pose }: { pose: string }) {
  switch (pose) {
    case 'explorando':
      return (
        <>
          <path fill="#f3e5b3" d="M37 67Q52 64 66 74Q79 63 94 66V92Q80 91 66 98Q50 90 37 92Z" />
          <path d="M66 74V97M43 74L59 78M43 81L59 85" />
          <path className={styles.page} fill="#fff5ce" d="M66 74Q76 62 87 60V86L66 97Z" />
        </>
      );
    case 'implementando':
      return (
        <>
          <path fill="#f0ebdc" d="M32 80L90 77L98 96L39 98Z" />
          <path d="M44 88H61" />
          <g className={styles.pencil}>
            <path fill="#ffda63" d="M59 90L63 76L90 48L99 57L71 85Z" />
            <path d="M63 76L71 85M85 54L93 62" />
          </g>
        </>
      );
    case 'comprobando':
      return (
        <g className={styles.glass}>
          <circle cx="66" cy="58" r="20" fill="#abe0f554" stroke="#fff1ba" strokeWidth="6" />
          <path d="M81 73L97 91" stroke="#f6c26c" strokeWidth="10" />
        </g>
      );
    case 'permiso':
      return (
        <path
          className={styles.hand}
          fill="#ffda83"
          d="M60 92L48 76Q44 67 52 69L59 76V51Q63 43 67 51V66V43Q71 36 75 43V65V47Q80 40 83 48V69V56Q90 50 91 59V78L84 94Z"
        />
      );
    case 'para_revisar':
      return (
        <g className={styles.paper}>
          <path fill="#fff5cf" d="M55 49H86L96 59V96H55Z" />
          <path d="M85 50V60H96M64 67H85M64 75H83M64 83H76" />
        </g>
      );
    case 'esperando':
      return (
        <path stroke="#ffda83" strokeWidth="7" d="M67 19C69 2 96 4 93 20Q92 26 81 31V36M81 47V48" />
      );
    case 'vacaciones':
      return <path stroke="#badeff" strokeWidth="4" d="M65 19H79L65 33H79M82 4H94L82 15H94" />;
    default:
      return null;
  }
}
export function StudentPortrait({ animal, pose }: { animal: string; pose: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, show] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver((entries) =>
      show(Boolean(entries[0]?.isIntersecting)),
    );
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const [fur, ...centers] = eyes[animal] ?? ['transparent'];
  return (
    <span ref={ref} className={styles.frame} data-phase={pose} data-visible={visible}>
      <span key={pose} className={styles.actor}>
        <span className={styles.head}>
          <Avatar animal={animal} size={36} />
          {(pose === 'libre' || pose === 'vacaciones') && (
            <svg viewBox="0 0 100 100" className={styles.lids}>
              {centers.map(([x, y, rx, ry]) => (
                <g key={x}>
                  <ellipse cx={x} cy={y} rx={rx} ry={ry} fill={fur} />
                  <path
                    d={['M', x - rx * 0.8, y, 'q', rx * 0.8, ry * 0.65, rx * 1.6, 0].join(' ')}
                    stroke="#36251b"
                    strokeWidth="3"
                    fill="none"
                  />
                </g>
              ))}
            </svg>
          )}
        </span>
        <svg
          viewBox="0 0 100 100"
          strokeWidth="3"
          stroke="#473522"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <Gesture pose={pose} />
        </svg>
      </span>
    </span>
  );
}
