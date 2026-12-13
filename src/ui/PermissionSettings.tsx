import {
  LEVEL_HELP,
  LEVEL_LABELS,
  PermissionLevelSchema,
  type PermissionPolicy,
} from '../core/policy';
import type { PolicyHandlers } from '../useClassroom';
import styles from './PermissionSettings.module.css';
import { t } from '../i18n';

const s = t.permissionSettings;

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
      aria-label={s.proposalsLabel}
      data-testid="reglas-propuestas"
      className={styles.section}
    >
      <h3 className={styles.heading}>{s.proposalTitle}</h3>
      {policy.proposals.map((proposal) => (
        <div key={proposal.key} className={styles.proposal}>
          <p className={styles.text}>
            {s.approvedTimes} <strong>{s.times(proposal.count)}</strong>{' '}
            {s.proposalQuestion(proposal.label)}
          </p>
          {policy.level === 'estricto' && <p className={styles.note}>{s.strictNote}</p>}
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.yes}
              onClick={() => handlers.accept(proposal.key)}
            >
              {s.createRule}
            </button>
            <button
              type="button"
              className={styles.no}
              onClick={() => handlers.dismiss(proposal.key)}
            >
              {s.keepAsking}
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
    <section aria-label={s.title} data-testid="ajustes-permisos" className={styles.section}>
      <h3 className={styles.heading}>{s.title}</h3>
      <div className={styles.levels} role="radiogroup" aria-label={s.levelLabel}>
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
      <p className={styles.note}>{s.blacklistNote}</p>
      <h4 className={styles.subheading}>{s.yourRules}</h4>
      {policy.rules.length === 0 ? (
        <p className={styles.note}>{s.noRules}</p>
      ) : (
        <ul className={styles.rules}>
          {policy.rules.map((rule) => (
            <li key={rule.key} className={styles.rule}>
              <span>{rule.label}</span>
              <button
                type="button"
                className={styles.no}
                aria-label={s.removeRuleLabel(rule.label)}
                onClick={() => handlers.remove(rule.key)}
              >
                {s.remove}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
