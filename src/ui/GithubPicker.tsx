import { useCallback, useEffect, useState } from 'react';
import {
  filterRepos,
  GithubAccountSchema,
  parseGithubSource,
  type GithubAccount,
} from '../core/github';
import { desktopBridge } from '../desktop';
import styles from './AgentList.module.css';
import { t } from '../i18n';

const s = t.agentList;

interface Props {
  onClone: (source: string) => Promise<void>;
  onClose: () => void;
}

/**
 * Conectar un repositorio de GitHub con tu cuenta: la app pregunta a `gh`
 * (que ya tiene tu sesión) por tus repos y eliges uno con el buscador. Sin
 * `gh` o sin sesión, dice cómo conectarla, y siempre se puede pegar una
 * dirección. Elegido, se clona en la carpeta que digas y se abre.
 */
export function GithubPicker({ onClone, onClose }: Props) {
  const [account, setAccount] = useState<GithubAccount | 'loading'>('loading');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);

  const fetchAccount = useCallback(() => {
    const bridge = desktopBridge();
    if (!bridge) return;
    bridge.githubAccount().then(
      (raw) => {
        const parsed = GithubAccountSchema.safeParse(raw);
        setAccount(parsed.success ? parsed.data : { connected: false, reason: 'error' });
      },
      () => setAccount({ connected: false, reason: 'error' }),
    );
  }, []);
  useEffect(fetchAccount, [fetchAccount]);
  const retry = () => {
    setAccount('loading');
    fetchAccount();
  };

  const pasted = parseGithubSource(query);
  const matches =
    account !== 'loading' && account.connected ? filterRepos(account.repos, query) : [];

  function clone(source: string) {
    if (busy) return;
    setBusy(true);
    onClone(source)
      .catch(() => undefined)
      .finally(() => {
        setBusy(false);
        onClose();
      });
  }

  return (
    <form
      className={styles.clone}
      data-testid="clonar-github"
      onSubmit={(e) => {
        e.preventDefault();
        const first = matches[0];
        if (pasted) clone(query.trim());
        else if (first) clone(first.fullName);
      }}
    >
      {account === 'loading' ? (
        <span className={styles.cloneNote}>{s.cloneLoading}</span>
      ) : account.connected ? (
        <span className={styles.cloneNote}>{s.cloneConnected(account.login)}</span>
      ) : (
        <span className={styles.projectBlocked}>
          {account.reason === 'sin-gh'
            ? s.cloneNoGh
            : account.reason === 'sin-sesion'
              ? s.cloneNoSession
              : s.cloneAccountError}{' '}
          <button type="button" className={styles.projectButton} onClick={retry}>
            {s.cloneRetry}
          </button>
        </span>
      )}
      <input
        aria-label={s.cloneLabel}
        placeholder={s.clonePlaceholder}
        value={query}
        maxLength={300}
        spellCheck={false}
        autoFocus
        disabled={busy}
        onChange={(e) => setQuery(e.target.value)}
      />
      {account !== 'loading' && account.connected && !pasted && (
        <ul className={styles.repos} aria-label={s.cloneReposLabel}>
          {matches.length === 0 ? (
            <li className={styles.cloneNote}>{s.cloneNoMatches}</li>
          ) : (
            matches.map((repo) => (
              <li key={repo.fullName}>
                <button
                  type="button"
                  disabled={busy}
                  title={repo.description ?? repo.fullName}
                  onClick={() => clone(repo.fullName)}
                >
                  <span>{repo.fullName}</span>
                  {repo.private && <small>{s.clonePrivate}</small>}
                </button>
              </li>
            ))
          )}
        </ul>
      )}
      {query.trim() !== '' && !pasted && matches.length === 0 && (
        <span className={styles.projectBlocked}>{s.cloneInvalid}</span>
      )}
      <span className={styles.cloneNote}>{busy ? s.cloning : s.cloneNote}</span>
      <span className={styles.cloneActions}>
        {pasted && (
          <button type="submit" className={styles.projectButton} disabled={busy}>
            {busy ? s.cloning : s.cloneGo}
          </button>
        )}
        <button type="button" className={styles.projectButton} disabled={busy} onClick={onClose}>
          {s.cloneCancel}
        </button>
      </span>
    </form>
  );
}
