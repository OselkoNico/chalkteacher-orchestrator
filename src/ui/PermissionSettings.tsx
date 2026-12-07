import {
  LEVEL_HELP,
  LEVEL_LABELS,
  PermissionLevelSchema,
  type PermissionPolicy,
} from '../core/policy';
import type { PolicyHandlers } from '../useClassroom';
import styles from './PermissionSettings.module.css';

/**
 * Las reglas que te propone la app al ver que apruebas lo mismo varias veces.
 * Salen en Revisar, encima de las peticiones; tú decides si se crean.
 */
export function RuleProposals({
  policy,
  handlers,
}: {
  policy: PermissionPolicy;
  handlers: PolicyHandlers;
}) {
  if (policy.proposals.length === 0) return null;
  return (
    <section
      aria-label="Reglas propuestas"
      data-testid="reglas-propuestas"
      className={styles.section}
    >
      <h3 className={styles.heading}>Te propongo una regla</h3>
      {policy.proposals.map((proposal) => (
        <div key={proposal.key} className={styles.proposal}>
          <p className={styles.text}>
            Has aprobado <strong>{proposal.count} veces</strong> «{proposal.label}». ¿Lo apruebo
            solo a partir de ahora?
          </p>
          {policy.level === 'estricto' && (
            <p className={styles.note}>
              Con el nivel Estricto se sigue preguntando: la regla vale en Smart y Confiado.
            </p>
          )}
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.yes}
              onClick={() => handlers.accept(proposal.key)}
            >
              Crear regla
            </button>
            <button
              type="button"
              className={styles.no}
              onClick={() => handlers.dismiss(proposal.key)}
            >
              Seguir preguntando
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}

/**
 * Cuánto preguntan los alumnos y tus reglas. Va en la pestaña Proyecto: el
 * nivel y las reglas son de este proyecto. La lista negra no se toca desde aquí.
 */
export function PermissionSettings({
  policy,
  handlers,
}: {
  policy: PermissionPolicy;
  handlers: PolicyHandlers;
}) {
  return (
    <section
      aria-label="Permisos de los alumnos"
      data-testid="ajustes-permisos"
      className={styles.section}
    >
      <h3 className={styles.heading}>Permisos de los alumnos</h3>
      <div className={styles.levels} role="radiogroup" aria-label="Nivel de permisos">
        {PermissionLevelSchema.options.map((level) => (
          <button
            key={level}
            type="button"
            role="radio"
            aria-checked={policy.level === level}
            className={styles.level}
            onClick={() => handlers.setLevel(level)}
          >
            {LEVEL_LABELS[level]}
          </button>
        ))}
      </div>
      <p className={styles.note}>{LEVEL_HELP[policy.level]}</p>
      <p className={styles.note}>
        La lista negra no cambia con el nivel: lo prohibido nunca se permite.
      </p>
      <h4 className={styles.subheading}>Tus reglas</h4>
      {policy.rules.length === 0 ? (
        <p className={styles.note}>
          Ninguna todavía. Si apruebas lo mismo dos veces, te propondré no volver a preguntarlo.
        </p>
      ) : (
        <ul className={styles.rules}>
          {policy.rules.map((rule) => (
            <li key={rule.key} className={styles.rule}>
              <span>{rule.label}</span>
              <button
                type="button"
                className={styles.no}
                aria-label={`Quitar la regla ${rule.label}`}
                onClick={() => handlers.remove(rule.key)}
              >
                Quitar
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
