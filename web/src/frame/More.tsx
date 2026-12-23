import { can } from '@hangover/shared';
import type { IconName } from '../icons.ts';
import { navigate } from '../router.ts';
import { Card, Icon } from '../ui.tsx';
import { InstallDialog, LoginCodeDialog } from './dialogs.tsx';
import { useT } from '../i18n/index.tsx';
import { useShell } from './shell.ts';

function Row({
  icon,
  text,
  onClick,
  page,
}: {
  icon: IconName;
  text: string;
  onClick: () => void;
  page?: boolean;
}) {
  return (
    <li>
      <button type="button" className="button-row" onClick={onClick}>
        <Icon name={icon} size={20} />
        <span className="center">
          <b>{text}</b>
        </span>
        {page && <Icon name="chevron-right" />}
      </button>
    </li>
  );
}

/** «More», only in the bottom navigation of the phone (docs/02-spec.md, UI concept). */
export function More() {
  const shell = useShell();
  const t = useT();
  const dark = shell.theme === 'dark';
  return (
    <div className="stack">
      <Card>
        <ul className="list">
          <Row icon="image" text={t.frame.nav.photos} page onClick={() => navigate('/photos')} />
          <Row
            icon="archive"
            text={t.frame.nav.weekends}
            page
            onClick={() => navigate('/weekends')}
          />
          {can(shell.actor, 'weekend.update', shell.current?.role ?? null, false) && (
            <Row icon="settings" text={t.frame.nav.admin} page onClick={() => navigate('/admin')} />
          )}
        </ul>
      </Card>
      <Card>
        <ul className="list">
          <Row
            icon={dark ? 'sun' : 'moon'}
            text={dark ? t.frame.nav.lightScheme : t.frame.nav.darkScheme}
            onClick={shell.toggleTheme}
          />
          <Row
            icon="smartphone"
            text={t.frame.more.homeScreen}
            onClick={() => shell.openDialog(<InstallDialog />)}
          />
          <Row
            icon="smartphone"
            text={t.frame.more.signInCodeApp}
            onClick={() => shell.openDialog(<LoginCodeDialog />)}
          />
          <Row icon="languages" text={t.common.otherLanguage} onClick={shell.toggleLanguage} />
          <Row
            icon="monitor-smartphone"
            text={t.frame.more.signedInDevices}
            page
            onClick={() => navigate('/devices')}
          />
          <Row icon="log-out" text={t.frame.more.signOutHere} onClick={shell.signOut} />
        </ul>
      </Card>
      <p className="ui-note">
        {t.frame.more.signedInAs} {shell.me.name} · {t.common.version}{' '}
        <span className="ui-mono">{shell.version}</span>
      </p>
    </div>
  );
}
