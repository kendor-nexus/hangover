import { useEffect, useState } from 'react';
import type { Me, Person } from '@hangover/shared';
import { api, ApiError, SIGNED_OUT, SIGNED_OUT_HERE } from './api.ts';
import { CodePage, InvitePage, isStandalone, NeutralPage } from './frame/Door.tsx';
import { Shell } from './frame/Shell.tsx';
import { LanguageProvider } from './i18n/index.tsx';
import { useHash, usePath } from './router.ts';
import { readMeta } from './sync/local.ts';
import { clearLocal } from './sync/sync.ts';

/** Signed in or not: the app, the page of a link, the code of the home screen or the neutral page. */
function Session() {
  const [me, setMe] = useState<Person | null | undefined>(undefined);
  useEffect(() => {
    void api<Me>('GET', '/api/me').then(
      (result) => setMe(result.person),
      async (error: unknown) => {
        if (error instanceof ApiError && error.status === 401) return setMe(null);
        // Without connection: the person signed in on this device, from the local state (F10).
        setMe((await readMeta('me')) ?? null);
      },
    );
    // Signed out here: nothing of the person stays on the device. Signed out elsewhere (F1.4): her
    // open and refused entries stay until she signs in again (F10.3).
    const here = () => {
      void clearLocal();
      setMe(null);
    };
    const elsewhere = () => {
      void clearLocal(true);
      setMe(null);
    };
    window.addEventListener(SIGNED_OUT_HERE, here);
    window.addEventListener(SIGNED_OUT, elsewhere);
    return () => {
      window.removeEventListener(SIGNED_OUT_HERE, here);
      window.removeEventListener(SIGNED_OUT, elsewhere);
    };
  }, []);
  if (me === undefined) return null;
  if (me === null) return isStandalone() ? <CodePage onSignedIn={setMe} /> : <NeutralPage />;
  return <Shell key={me.id} me={me} />;
}

export function App() {
  const path = usePath();
  const hash = useHash();
  return (
    <LanguageProvider>
      {/* The secret stays in the fragment, so it reaches neither server logs nor referrers. */}
      {path === '/e' ? <InvitePage key={hash} token={hash} /> : <Session />}
    </LanguageProvider>
  );
}
