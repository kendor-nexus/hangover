import { useMemo } from 'react';
import { can, clockOf, programDays, type ProgramEntry } from '@hangover/shared';
import { useShell } from '../../frame/shell.ts';
import { useT } from '../../i18n/index.tsx';
import { Button, Card, Empty, Icon, PageHead } from '../../ui.tsx';
import { dayHeading, entryTitle, KIND_ICON, kindLabel, programOf, programShown } from './format.ts';
import { ItemDialog } from './ItemDialog.tsx';
import { ItemForm } from './ItemForm.tsx';

/** One entry of a day as a button that opens its detail (F6.2). */
function EntryButton({ entry }: { entry: ProgramEntry }) {
  const shell = useShell();
  const t = useT().program;
  const program = programOf(shell.modules)!;
  const { item } = entry;
  const mine = program.documents.filter((d) => d.itemId === item.id && d.personId === shell.me.id);
  const shared = program.documents.filter((d) => d.itemId === item.id && d.personId === null);
  const going = item.attendees.includes(shell.me.id);
  return (
    <button
      type="button"
      className="entry"
      onClick={() => shell.openDialog(<ItemDialog itemId={item.id} />)}
    >
      <span className="ui-num">{clockOf(entry.at, item.timeZone)}</span>
      <span>
        <b>{entryTitle(entry)}</b>
        <br />
        <span className="ui-note">{item.place ?? ' '}</span>
      </span>
      <span className="entry__foot">
        <span>
          <Icon name={KIND_ICON[item.kind]} />
          {kindLabel(item.kind)}
        </span>
        {item.kind === 'excursion' && (
          <span>
            <Icon name="users" />
            {item.attendees.length}
            {going ? t.page.going : ''}
          </span>
        )}
        {shared.length > 0 && (
          <span>
            <Icon name="file-text" />
            {shared.length}
          </span>
        )}
        {mine.length > 0 && (
          <span>
            <Icon name="ticket" />
            {mine[0]!.title}
          </span>
        )}
      </span>
    </button>
  );
}

/** Program of the weekend by day, four days next to each other on a wide screen (F6.2). */
export function Program() {
  const shell = useShell();
  const t = useT().program;
  const { detail } = shell;
  const program = programOf(shell.modules);
  const days = useMemo(() => (program ? programDays(program.items) : []), [program]);
  if (!detail && shell.current) return null;
  if (!detail || !program || !programShown(detail.state)) {
    return (
      <>
        <PageHead title={t.title} lead={detail?.title ?? t.lead} />
        <Card>
          <Empty icon="route" title={t.soon.title} text={t.soon.text} />
        </Card>
      </>
    );
  }
  const organizer = can(shell.actor, 'program.manage', detail.role, false);
  return (
    <>
      <PageHead
        title={t.title}
        lead={detail.destination ? `${detail.destination}` : detail.title}
        actions={
          organizer && (
            <Button
              kind="primary"
              icon="plus"
              disabled={!shell.online || detail.state === 'archive'}
              onClick={() => shell.openDialog(<ItemForm firstDay={detail.startsOn} />)}
            >
              {t.page.newEntry}
            </Button>
          )
        }
      />
      {days.length === 0 ? (
        <Card>
          <Empty
            icon="route"
            title={t.page.empty.title}
            text={organizer ? t.page.empty.organizer : t.page.empty.other}
          />
        </Card>
      ) : (
        <div className="days">
          {days.map(({ day, entries }) => {
            const heading = dayHeading(day);
            return (
              <section key={day} className="day">
                <h2>
                  {heading.weekday} <span>{heading.date}</span>
                </h2>
                {entries.map((entry) => (
                  <EntryButton key={`${entry.item.id}-${entry.edge}`} entry={entry} />
                ))}
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
