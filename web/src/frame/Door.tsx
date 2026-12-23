import { useEffect, useState, type FormEvent } from 'react';
import { normalizeLoginCode, type Me, type Person } from '@hangover/shared';
import { api } from '../api.ts';
import { AppMark } from '../AppMark.tsx';
import { useT } from '../i18n/index.tsx';
import { navigate } from '../router.ts';
import { Button } from '../ui.tsx';

/** Page without access: no name, place or date (F1.3). */
export function NeutralPage({ lead }: { lead?: string }) {
  const t = useT();
  return (
    <main className="door">
      <AppMark size={56} />
      <h1 className="ui-pagehead__title">hangover</h1>
      <p className="quiet">{lead ?? t.frame.door.neutral}</p>
    </main>
  );
}

/** Page of an invitation link: only «Sign in» signs in, so link previews do nothing (F1.1). */
export function InvitePage({ token }: { token: string }) {
  const t = useT();
  const [name, setName] = useState<string | null | undefined>(undefined);
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void api<{ name: string }>('POST', '/api/auth/invite', { token }).then(
      (invite) => setName(invite.name),
      () => setName(null),
    );
  }, [token]);
  if (name === undefined) return null;
  if (name === null) {
    return <NeutralPage lead={t.frame.door.invalidLink} />;
  }
  const signIn = async () => {
    setBusy(true);
    try {
      await api('POST', '/api/auth/invite/session', { token });
      navigate('/', { replace: true });
    } catch {
      setName(null);
    }
  };
  const showCode = async () => {
    const result = await api<{ code: string }>('POST', '/api/auth/invite/code', { token });
    setCode(result.code);
  };
  return (
    <main className="door">
      <AppMark size={56} />
      <h1 className="ui-pagehead__title">{t.frame.door.inviteFor(name)}</h1>
      <p className="quiet">{t.frame.door.inviteText}</p>
      <Button kind="primary large" onClick={() => void signIn()} disabled={busy}>
        {t.frame.door.signIn}
      </Button>
      <div className="code-field">
        {code ? (
          <>
            <div className="login-code" aria-label={t.frame.door.signInCode}>
              {code}
            </div>
            <span className="ui-note">{t.frame.door.codeHint}</span>
          </>
        ) : (
          <Button kind="ghost" icon="smartphone" onClick={() => void showCode()}>
            {t.frame.door.codeForApp}
          </Button>
        )}
      </div>
    </main>
  );
}

/** The app on the home screen has its own storage and signs in with a code (F1.5). */
export function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function CodePage({ onSignedIn }: { onSignedIn: (person: Person) => void }) {
  const t = useT();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!normalizeLoginCode(code)) return setError(t.frame.door.codeFormat);
    setBusy(true);
    try {
      onSignedIn((await api<Me>('POST', '/api/auth/code/session', { code })).person);
    } catch {
      setBusy(false);
      setError(t.frame.door.codeInvalid);
    }
  };
  return (
    <main className="door">
      <AppMark size={56} />
      <h1 className="ui-pagehead__title">hangover</h1>
      <p className="quiet">{t.frame.door.codeIntro}</p>
      <form onSubmit={(e) => void submit(e)}>
        <input
          className="ui-input"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          aria-label={t.frame.door.signInCode}
          placeholder="XXXX-XXXX"
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={9}
        />
        <Button type="submit" kind="primary large" disabled={busy}>
          {t.frame.door.signIn}
        </Button>
        <p className="ui-field__error hint" role="alert">
          {error}
        </p>
      </form>
    </main>
  );
}
