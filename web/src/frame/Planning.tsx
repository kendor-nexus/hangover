import { useState } from 'react';
import { STEP_OF_STATE, type WeekendDetail } from '@hangover/shared';
import { NoWeekend } from './NoWeekend.tsx';
import { useShell } from './shell.ts';
import { useT } from '../i18n/index.tsx';
import { Icon, PageHead } from '../ui.tsx';
import { DatesTab } from '../modules/dates/DatesTab.tsx';
import { DestinationTab } from '../modules/destination/DestinationTab.tsx';
import { ResponsesTab } from '../modules/responses/ResponsesTab.tsx';

type Tab = 'dates' | 'responses' | 'destination';

/** Tab to show first: the one of the current step. */
const tabOf = (detail: WeekendDetail): Tab =>
  detail.state === 'dates' ? 'dates' : detail.state === 'responses' ? 'responses' : 'destination';

/** Tab is done once the weekend has moved past its step. */
const DONE_FROM: Record<Tab, number> = { dates: 1, responses: 2, destination: 3 };

/** Planning: dates, responses and destination in tabs (docs/02-spec-ui.html, Planning). */
export function Planning() {
  const t = useT();
  const { detail, current, online } = useShell();
  const [chosen, setChosen] = useState<Tab | null>(null);
  // Nothing appears while the weekend loads, so nothing jumps away later (N8).
  if (!detail && current) return null;
  if (!detail) {
    return (
      <>
        <PageHead title={t.frame.planning.title} lead={t.frame.planning.lead} />
        <NoWeekend text={t.frame.planning.empty} />
      </>
    );
  }
  const tab = chosen ?? tabOf(detail);
  const tabs: [Tab, string][] = [
    ['dates', t.frame.planning.tabs.dates],
    ['responses', t.frame.planning.tabs.responses],
    ['destination', t.frame.planning.tabs.destination],
  ];
  const step = STEP_OF_STATE[detail.state];
  return (
    <>
      <PageHead title={t.frame.planning.title} lead={t.frame.planning.lead} />
      <div className="ui-tabs" role="tablist">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            className="ui-tab"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setChosen(id)}
          >
            {label} <span className="tick">{step >= DONE_FROM[id] && <Icon name="check" />}</span>
          </button>
        ))}
      </div>
      {/* Without connection the answers are only readable (F10.4). */}
      {tab === 'dates' && (
        <fieldset className="offline-disabled" disabled={!online}>
          <DatesTab detail={detail} onFixed={() => setChosen('responses')} />
        </fieldset>
      )}
      {tab === 'responses' && (
        <fieldset className="offline-disabled" disabled={!online}>
          <ResponsesTab detail={detail} />
        </fieldset>
      )}
      {tab === 'destination' && <DestinationTab detail={detail} />}
    </>
  );
}
