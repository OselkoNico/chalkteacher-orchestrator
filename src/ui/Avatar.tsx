import styles from './Avatar.module.css';

/**
 * Los retratos de profesores y alumnos (hechos con Codex), guardados en el
 * propio repositorio: la CSP de la app no deja cargar imágenes de fuera.
 * Vite les pone huella en el nombre al compilar.
 */
const FILES = import.meta.glob<string>('../assets/avatares/*/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
});
const URLS = new Map(
  Object.entries(FILES).map(([path, url]) => [path.split('/').at(-1)?.replace('.webp', ''), url]),
);

/** El retrato de un animal; si no hay (un emoji de antes), se enseña tal cual. */
export function Avatar({ animal, size = 28 }: { animal: string; size?: number }) {
  const url = URLS.get(animal);
  if (!url) {
    return (
      <span className={styles.text} aria-hidden="true">
        {animal}
      </span>
    );
  }
  return (
    <img
      className={styles.img}
      src={url}
      width={size}
      height={size}
      alt=""
      draggable={false}
      data-avatar={animal}
    />
  );
}
