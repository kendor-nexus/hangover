import { can } from '@hangover/shared';
import { useT } from '../i18n/index.tsx';
import { Button, Card, PageHead } from '../ui.tsx';
import { NewWeekendDialog } from './WeekendDialogs.tsx';
import { useShell } from './shell.ts';
import { ordered, WeekendList } from './WeekendList.tsx';

/** All weekends, current and archive apart; the administrator creates new ones (F2.3, F2.7, F2.8). */
export function Weekends() {
  const t = useT();
  const shell = useShell();
  const { current, archive } = ordered(shell.weekends);
  return (
    <>
      <PageHead
        title={t.frame.weekends.pageTitle}
        lead={t.frame.weekends.lead}
        actions={
          can(shell.actor, 'weekend.create', null, false) && (
            <Button
              kind="primary"
              icon="plus"
              disabled={!shell.online}
              onClick={() => shell.openDialog(<NewWeekendDialog />)}
            >
              {t.frame.weekends.newWeekend}
            </Button>
          )
        }
      />
      <div className="columns columns--equal">
        <Card title={t.frame.weekends.current}>
          {current.length ? (
            <WeekendList weekends={current} />
          ) : (
            <p className="quiet">{t.frame.weekends.noneCurrent}</p>
          )}
        </Card>
        <Card title={t.frame.weekends.archive}>
          {archive.length ? (
            <WeekendList weekends={archive} />
          ) : (
            <p className="quiet">{t.frame.weekends.noneArchive}</p>
          )}
        </Card>
      </div>
    </>
  );
}
