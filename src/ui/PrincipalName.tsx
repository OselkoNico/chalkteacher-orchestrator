import { useEffect, useState } from 'react';
import { PrincipalNameSchema } from '../core/greeting';
import { desktopBridge } from '../desktop';
import styles from './SchoolSettings.module.css';
import { t } from '../i18n';

const s = t.schoolSettings;

/** Tu nombre de director, para el saludo al abrir la app. Se guarda en este equipo. */
export function PrincipalName() {
  const bridge = desktopBridge();
  const [saved, setSaved] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!bridge) return;
    let live = true;
    bridge.getPrincipal().then(
      (name) => {
        const parsed = PrincipalNameSchema.safeParse(name);
        if (!live) return;
        setSaved(parsed.success ? parsed.data : '');
        setDraft(parsed.success ? parsed.data : '');
      },
      () => live && setSaved(''),
    );
    return () => {
      live = false;
    };
  }, [bridge]);

  if (!bridge || saved === null) return null;
  const clean = PrincipalNameSchema.parse(draft.slice(0, 40));
  return (
    <>
      <h4 className={styles.section}>{s.principal}</h4>
      <p className={styles.note}>{s.principalNote}</p>
      <form
        className={styles.principal}
        onSubmit={(e) => {
          e.preventDefault();
          bridge.setPrincipal(clean).then(
            () => {
              setSaved(clean);
              setDraft(clean);
              setDone(true);
            },
            (error: unknown) => console.error('No se pudo guardar tu nombre', error),
          );
        }}
      >
        <input
          aria-label={s.principalLabel}
          value={draft}
          maxLength={40}
          onChange={(e) => {
            setDone(false);
            setDraft(e.target.value);
          }}
        />
        <button type="submit" disabled={clean === saved}>
          {s.principalSave}
        </button>
        {done && <span className={styles.note}>{s.principalSaved}</span>}
      </form>
    </>
  );
}
