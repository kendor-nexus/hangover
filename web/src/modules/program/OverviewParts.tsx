import { clockOf, dayOf, dueDocuments, formatDate, programDays } from '@hangover/shared';
import { useShell } from '../../frame/shell.ts';
import { useT } from '../../i18n/index.tsx';
import { navigate } from '../../router.ts';
import { Button, Card, Empty, Icon } from '../../ui.tsx';
import { dayWord, entryTitle, programOf, programShown } from './format.ts';
import { useNow } from './now.ts';
import { ItemDialog } from './ItemDialog.tsx';
import { DocumentViewer } from './Viewer.tsx';

/** From the day before: every due document of the person as a big button, by time (F6.8). */
export function QuickAccess() {
  const shell = useShell();
  const t = useT().program;
  const now = useNow();
  const program = programOf(shell.modules);
  if (!program) return null;
  const due = dueDocuments(program, shell.me.id, now);
  return (
    <>
      {due.map(({ item, document }) => (
        <button
          key={document.id}
          type="button"
          className="quick"
          onClick={() => shell.openDialog(<DocumentViewer documentId={document.id} />)}
        >
          <Icon name="ticket" size={26} />
          <span>
            <b>{t.show(document.title)}</b>
            <br />
            {item.title}, {dayWord(item, now)} {clockOf(item.startsAt, item.timeZone)}
          </span>
          <Icon name="chevron-right" size={22} />
        </button>
      ))}
    </>
  );
}

/** The next entries of the program on the overview, or why there are none yet. */
export function NextEntries() {
  const shell = useShell();
  const t = useT().program;
  const now = useNow().getTime();
  const program = programOf(shell.modules);
  const shown = programShown(shell.detail?.state) && program;
  if (!shown) {
    return (
      <Card title={t.title}>
        <Empty icon="route" title={t.soon.title} text={t.soon.text} />
      </Card>
    );
  }
  const next = programDays(program.items)
    .flatMap((d) => d.entries)
    .filter((e) => Date.parse(e.at) >= now)
    .slice(0, 3);
  return (
    <Card
      title={t.title}
      right={
        <Button kind="ghost sm" onClick={() => navigate('/program')}>
          {t.all}
        </Button>
      }
    >
      {next.length === 0 ? (
        <p className="ui-note">{program.items.length ? t.nothingLeft : t.noEntriesYet}</p>
      ) : (
        <ul className="list">
          {next.map((entry) => (
            <li key={`${entry.item.id}-${entry.edge}`}>
              <button
                type="button"
                className="button-row"
                onClick={() => shell.openDialog(<ItemDialog itemId={entry.item.id} />)}
              >
                <span className="ui-num quiet">
                  {formatDate(dayOf(entry.at, entry.item.timeZone), { year: false, weekday: true })}{' '}
                  {clockOf(entry.at, entry.item.timeZone)}
                </span>
                <span className="center">
                  <b>{entryTitle(entry)}</b>
                  <span className="ui-note truncate">{entry.item.place ?? ' '}</span>
                </span>
                <Icon name="chevron-right" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
