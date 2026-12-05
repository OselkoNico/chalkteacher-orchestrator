/** El Profesor Búho dibujado a tiza: la mascota del orquestador. */
export function Owl({ size = 28 }: { size?: number }) {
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
      <path d="M8 7l3 3M24 7l-3 3" />
      <path d="M6 15c0-5 4.5-8 10-8s10 3 10 8v6c0 4-4.5 7-10 7S6 25 6 21z" />
      <circle cx="12" cy="15" r="3.2" />
      <circle cx="20" cy="15" r="3.2" />
      <circle cx="12" cy="15" r="0.9" fill="var(--tiza-amarilla)" stroke="none" />
      <circle cx="20" cy="15" r="0.9" fill="var(--tiza-amarilla)" stroke="none" />
      <path d="m15 19 1 1.6 1-1.6" />
    </svg>
  );
}
