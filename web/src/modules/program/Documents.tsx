import { clockOf, dayOf, formatDate, type ProgramDocument } from '@hangover/shared';
import { initialsFor, useShell } from '../../frame/shell.ts';
import { useT } from '../../i18n/index.tsx';
import { useStoredFiles } from '../../sync/files.ts';
import { Card, Empty, Icon, Initials, PageHead } from '../../ui.tsx';
import { programOf, programShown } from './format.ts';
import { ItemDialog } from './ItemDialog.tsx';
import { DocumentViewer } from './Viewer.tsx';

/** Own and shared documents, and for organizers who still lacks one (F6.3, F6.6, F6.9, F6.11). */
export function Documents() {
  const shell = useShell();
  const t = useT().program.documents;
  const stored = useStoredFiles();
  const { detail } = shell;
  const program = programOf(shell.modules);
  if (!detail && shell.current) return null;
  if (!detail || !program || !programShown(detail.state)) {
    return (
      <>
        <PageHead title={t.title} lead={t.lead} />
        <Card>
          <Empty icon="file-text" title={t.empty.title} text={t.empty.text} />
        </Card>
      </>
    );
  }
  const items = new Map(program.items.map((i) => [i.id, i]));
  const names = new Map(detail.participants.map((p) => [p.personId, p.name]));
  const byTime = (a: ProgramDocument, b: ProgramDocument) =>
    (items.get(a.itemId)?.startsAt ?? '').localeCompare(items.get(b.itemId)?.startsAt ?? '') ||
    a.title.localeCompare(b.title);
  const mine = program.documents.filter((d) => d.personId === shell.me.id).sort(byTime);
  const shared = program.documents.filter((d) => d.personId === null).sort(byTime);
  const when = (d: ProgramDocument) => {
    const item = items.get(d.itemId);
    return item
      ? `${formatDate(dayOf(item.startsAt, item.timeZone), { year: false, weekday: true })} ${clockOf(item.startsAt, item.timeZone)}`
      : '';
  };
  const row = (d: ProgramDocument, icon: 'ticket' | 'file-text') => (
    <li key={d.id}>
      <button
        type="button"
        className="button-row"
        onClick={() => shell.openDialog(<DocumentViewer documentId={d.id} />)}
      >
        <Icon name={icon} size={22} />
        <span className="center">
          <b>
            {d.title}: {items.get(d.itemId)?.title}
          </b>
          <span className="ui-note truncate">{when(d)}</span>
        </span>
        <span className={`ui-badge${stored.has(d.sha256) ? ' ui-badge--ok' : ''}`}>
          {stored.has(d.sha256) ? t.ready : t.follows}
        </span>
        <Icon name="chevron-right" />
      </button>
    </li>
  );
  const missing = program.missing.filter((m) => items.has(m.itemId));
  return (
    <>
      <PageHead title={t.title} lead={t.lead} />
      <div className="columns columns--equal">
        <div className="stack">
          <Card title={t.mine}>
            {mine.length ? (
              <ul className="list">{mine.map((d) => row(d, 'ticket'))}</ul>
            ) : (
              <p className="ui-note">{t.noneOwn}</p>
            )}
          </Card>
          {missing.length > 0 && (
            <Card title={t.missing}>
              <ul className="list">
                {missing.map((m) => {
                  const item = items.get(m.itemId)!;
                  return (
                    <li key={m.itemId}>
                      <button
                        type="button"
                        className="button-row"
                        onClick={() => shell.openDialog(<ItemDialog itemId={item.id} />)}
                      >
                        <span className="center">
                          <b>{item.title}</b>
                          <span className="ui-note truncate">
                            {formatDate(dayOf(item.startsAt, item.timeZone), {
                              year: false,
                              weekday: true,
                            })}{' '}
                            {clockOf(item.startsAt, item.timeZone)}
                          </span>
                        </span>
                        <span className="people">
                          {m.personIds.map((id) => {
                            const name = names.get(id) ?? '';
                            return (
                              <Initials
                                key={id}
                                name={name}
                                initials={initialsFor(shell, name)}
                                missing
                              />
                            );
                          })}
                        </span>
                        <Icon name="chevron-right" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
        </div>
        <Card title={t.shared}>
          {shared.length ? (
            <ul className="list">{shared.map((d) => row(d, 'file-text'))}</ul>
          ) : (
            <p className="ui-note">{t.noneShared}</p>
          )}
        </Card>
      </div>
    </>
  );
}
