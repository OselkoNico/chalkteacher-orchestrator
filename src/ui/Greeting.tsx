import { useEffect, useState } from 'react';
import { PrincipalNameSchema, principalGreeting } from '../core/greeting';
import type { ClassroomState } from '../core/types';
import { desktopBridge } from '../desktop';
import styles from './Greeting.module.css';
import { t } from '../i18n';

const s = t.greeting;

/** Una vez cerrado, no vuelve hasta que abras la app otra vez. */
let closedThisLaunch = false;

/**
 * El saludo al director al abrir la app: buenos días (o tardes, o noches) y
 * lo que te espera. Lo monta el código con el aula, sin llamar a ningún
 * modelo, y no entra en la conversación ni en el historial.
 */
export function Greeting({ state }: { state: ClassroomState }) {
  const [name, setName] = useState<string | null>(null);
  const [closed, setClosed] = useState(closedThisLaunch);
  const [now] = useState(() => new Date());

  useEffect(() => {
    const bridge = desktopBridge();
    if (!bridge) return;
    let live = true;
    bridge.getPrincipal().then(
      (saved) => {
        const parsed = PrincipalNameSchema.safeParse(saved);
        if (live) setName(parsed.success ? parsed.data : '');
      },
      () => live && setName(''),
    );
    return () => {
      live = false;
    };
  }, []);

  if (closed || name === null) return null;
  const greeting = principalGreeting(name, now, state);
  return (
    <aside className={styles.greeting} aria-label={s.label} data-testid="saludo-director">
      <p>
        <strong>{greeting.title}</strong>{' '}
        {greeting.items.length > 0 ? `${capitalize(greeting.items.join(' · '))}.` : s.nothing}
      </p>
      <button
        type="button"
        aria-label={s.close}
        title={s.close}
        onClick={() => {
          closedThisLaunch = true;
          setClosed(true);
        }}
      >
        ×
      </button>
    </aside>
  );
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
