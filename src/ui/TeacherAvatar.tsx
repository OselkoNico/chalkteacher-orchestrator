import { Owl } from './Owl';

/** La cara del profesor contratado: el búho a tiza o el emoji de su animal. */
export function TeacherAvatar({
  animal,
  size = 24,
}: {
  animal: string | undefined;
  size?: number;
}) {
  if (!animal || animal === '🦉') return <Owl size={size} />;
  return (
    <span aria-hidden="true" style={{ fontSize: Math.round(size * 0.8), lineHeight: 1 }}>
      {animal}
    </span>
  );
}
