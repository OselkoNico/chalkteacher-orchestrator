import { studentCatalog } from '../core/avatars';
import type { ClassroomState } from '../core/types';
import { Avatar } from './Avatar';
import styles from './StudentPicker.module.css';

interface Props {
  state: ClassroomState;
  onChange: (providerId: string, order: string[]) => void;
}

/**
 * Elegir qué animales salen como alumnos de cada IA y en qué orden. Es solo
 * estético: cambia el retrato y el nombre de cada pupitre, no su trabajo.
 */
export function StudentPicker({ state, onChange }: Props) {
  return (
    <section className={styles.page} aria-label="Elegir alumnos" data-testid="elegir-alumnos">
      <p className={styles.lead}>
        Para cada IA, los animales que salen como alumnos y en qué orden: el primer pupitre de esa
        IA lleva el primero, y así. Solo cambia su retrato y su nombre.
      </p>
      {state.providers.map((provider) => {
        const catalog = studentCatalog(provider.id);
        const seats = state.agents.filter((a) => a.providerId === provider.id).length;
        const saved = state.studentOrder[provider.id];
        // Sin elegir todavía: los alumnos de ahora y luego el resto del catálogo.
        const current = state.agents
          .filter((a) => a.providerId === provider.id)
          .map((a) => a.animal)
          .filter((id) => catalog.some((c) => c.id === id));
        const order = saved ?? [
          ...current,
          ...catalog.map((c) => c.id).filter((id) => !current.includes(id)),
        ];
        const rest = catalog.filter((c) => !order.includes(c.id));
        const name = (id: string) => catalog.find((c) => c.id === id)?.name ?? id;
        const move = (from: number, to: number) => {
          const next = [...order];
          const [item] = next.splice(from, 1);
          if (item === undefined) return;
          next.splice(to, 0, item);
          onChange(provider.id, next);
        };

        return (
          <div key={provider.id} className={styles.ia} data-testid={`orden-${provider.id}`}>
            <h3>
              {provider.name}
              <small>
                {seats} {seats === 1 ? 'pupitre' : 'pupitres'}
              </small>
            </h3>
            <ol className={styles.list}>
              {order.map((id, i) => (
                <li key={id} className={i < seats ? styles.seated : undefined}>
                  <span className={styles.place}>{i + 1}</span>
                  <Avatar animal={id} size={40} />
                  <span className={styles.name}>{name(id)}</span>
                  {i < seats && <span className={styles.tag}>en pupitre</span>}
                  <span className={styles.tools}>
                    <button
                      type="button"
                      disabled={i === 0}
                      onClick={() => move(i, i - 1)}
                      aria-label={`Subir ${name(id)}`}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={i === order.length - 1}
                      onClick={() => move(i, i + 1)}
                      aria-label={`Bajar ${name(id)}`}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      disabled={order.length <= seats}
                      onClick={() =>
                        onChange(
                          provider.id,
                          order.filter((o) => o !== id),
                        )
                      }
                      aria-label={`Quitar ${name(id)}`}
                      title={
                        order.length <= seats
                          ? 'Hacen falta al menos tantos como pupitres'
                          : 'Quitar de la lista'
                      }
                    >
                      ✕
                    </button>
                  </span>
                </li>
              ))}
            </ol>
            {rest.length > 0 && (
              <div className={styles.rest}>
                <span>Fuera de la lista:</span>
                {rest.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onChange(provider.id, [...order, c.id])}
                    aria-label={`Añadir ${c.name}`}
                  >
                    <Avatar animal={c.id} size={28} /> {c.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
