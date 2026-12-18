import { useEffect, useState } from 'react';
import { z } from 'zod';
import { desktopBridge } from '../desktop';
import styles from './SchoolSettings.module.css';
import { t } from '../i18n';

const s = t.schoolSettings;

const AboutSchema = z.object({ version: z.string().max(40), electron: z.string().max(40) });
type Doc = 'license' | 'thirdParty' | 'chromium';

/**
 * Ajustes > Acerca de: la versión, la licencia de Chalkteacher y los avisos
 * de las librerías de terceros que trae dentro (las licencias obligan a
 * conservarlos y a que se puedan leer).
 */
export function About() {
  const bridge = desktopBridge();
  const [about, setAbout] = useState<z.infer<typeof AboutSchema> | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    if (!bridge) return;
    let live = true;
    bridge.about().then(
      (raw) => {
        const parsed = AboutSchema.safeParse(raw);
        if (live && parsed.success) setAbout(parsed.data);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [bridge]);

  const open = (doc: Doc) =>
    void bridge?.openLegal(doc).then(
      (ok) => setMissing(!ok),
      () => setMissing(true),
    );

  return (
    <div data-testid="acerca-de">
      <p className={styles.note}>
        <strong>{s.aboutVersion(about?.version ?? '')}</strong>
        {about && <span className={styles.muted}> · Electron {about.electron}</span>}
      </p>
      <p className={styles.note}>{s.aboutCopyright}</p>
      <p className={styles.note}>{s.aboutNote}</p>
      {bridge ? (
        <p className={`${styles.note} ${styles.legal}`}>
          {(
            [
              ['license', s.aboutLicense],
              ['thirdParty', s.aboutThirdParty],
              ['chromium', s.aboutChromium],
            ] as const
          ).map(([doc, label]) => (
            <button
              type="button"
              key={doc}
              className={styles.update}
              data-testid={`licencia-${doc}`}
              onClick={() => open(doc)}
            >
              {label}
            </button>
          ))}
        </p>
      ) : (
        <p className={styles.note}>{s.onlyDesktop}</p>
      )}
      {missing && (
        <p className={styles.note} role="status">
          {s.aboutMissing}
        </p>
      )}
    </div>
  );
}
