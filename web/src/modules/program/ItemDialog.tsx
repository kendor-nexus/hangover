import { useState } from 'react';
import {
  can,
  dayOf,
  excursionExpense,
  PERSONAL_DOCUMENT_REFUSED,
  type ProgramDocument,
} from '@hangover/shared';
import { api, ApiError } from '../../api.ts';
import { ConfirmDialog } from '../../frame/dialogs.tsx';
import { initialsFor, useShell } from '../../frame/shell.ts';
import { texts, useT } from '../../i18n/index.tsx';
import { useStoredFiles } from '../../sync/files.ts';
import { Button, Choice, Dialog, Icon, Initials } from '../../ui.tsx';
import { personalTitle, programOf, whenText } from './format.ts';
import { ItemForm } from './ItemForm.tsx';
import { UploadButton } from './Upload.tsx';
import { uploadDocument } from './upload.ts';
import { DocumentViewer } from './Viewer.tsx';

const baseName = (file: File) =>
  file.name.replace(/\.[^.]+$/, '').slice(0, 120) || texts().program.document;

/** Item of the program with sign-up and documents (F6.3, F6.4, F6.6, F6.11). */
export function ItemDialog({ itemId }: { itemId: string }) {
  const shell = useShell();
  const tt = useT();
  const t = tt.program.item;
  const program = programOf(shell.modules);
  const item = program?.items.find((i) => i.id === itemId);
  // A sign-up not yet in the state of the device shows as made until the state changes (N8).
  const [wish, setWish] = useState<{ value: boolean; from: boolean } | null>(null);
  const stored = useStoredFiles();
  const attending = item?.attendees.includes(shell.me.id) ?? false;
  if (!item || !program || !shell.detail) return null;

  const detail = shell.detail;
  const weekendId = detail.id;
  const role = detail.role;
  const organizer = can(shell.actor, 'program.manage', role, false);
  const takesPart = detail.participants.some((p) => p.personId === shell.me.id);
  const names = new Map(detail.participants.map((p) => [p.personId, p.name]));
  const initialsOf = (id: string) => {
    const name = names.get(id) ?? '';
    return initialsFor(shell, name);
  };
  const documents = program.documents.filter((d) => d.itemId === item.id);
  const shared = documents.filter((d) => d.personId === null);
  const personal = (id: string) => documents.find((d) => d.personId === id);
  const mine = personal(shell.me.id);
  const missing = new Set(program.missing.find((m) => m.itemId === item.id)?.personIds ?? []);
  // Who is listed per person: those with a document and those who still lack one.
  const listed = [
    ...new Set([...documents.flatMap((d) => (d.personId ? [d.personId] : [])), ...missing]),
  ]
    .filter((id) => names.has(id))
    .sort((a, b) => (names.get(a)! < names.get(b)! ? -1 : 1));
  // An archived weekend takes no more changes (F6.12); the buttons stay locked like without reception.
  const online = shell.online && detail.state !== 'archive';
  const zoneNote = item.timeZone !== 'Europe/Zurich' ? t.zoneNote(item.timeZone) : null;

  const open = (document: ProgramDocument) =>
    shell.openDialog(<DocumentViewer documentId={document.id} />);
  const send = (personId: string | undefined, fallback: string) => async (file: File) => {
    try {
      await uploadDocument(
        weekendId,
        item.id,
        file,
        personId === undefined ? baseName(file) : fallback,
        personId,
      );
    } catch (error) {
      // The sign-off came from another device and this state is stale: say why and reload it,
      // so the button disappears (F6.6).
      if (error instanceof ApiError && error.serverMessage === PERSONAL_DOCUMENT_REFUSED) {
        shell.refresh();
        shell.toast(t.notSignedUp);
        return;
      }
      throw error;
    }
    shell.refresh();
    shell.toast(t.saved);
  };
  const sign = async (value: 'yes' | 'no') => {
    setWish({ value: value === 'yes', from: attending });
    try {
      await api('PUT', `/api/weekends/${weekendId}/program/items/${item.id}/attendance`, {
        attending: value === 'yes',
      });
      shell.refresh();
    } catch {
      setWish(null);
      shell.toast(t.notSaved);
    }
  };
  const removeDocument = (document: ProgramDocument) =>
    shell.openDialog(
      <ConfirmDialog
        title={t.removeDocument.title}
        text={t.removeDocument.text(document.title)}
        action={tt.common.delete}
        danger
        onConfirm={async () => {
          await api('DELETE', `/api/weekends/${weekendId}/program/documents/${document.id}`);
          shell.refresh();
          shell.openDialog(<ItemDialog itemId={item.id} />);
        }}
      />,
    );
  const removeItem = () =>
    shell.openDialog(
      <ConfirmDialog
        title={t.removeItem.title}
        text={t.removeItem.text(item.title)}
        action={tt.common.delete}
        danger
        onConfirm={async () => {
          await api('DELETE', `/api/weekends/${weekendId}/program/items/${item.id}`);
          shell.refresh();
          shell.closeDialog();
        }}
      />,
    );
  const row = (label: string, value: string | null) =>
    value ? (
      <>
        <dt>{label}</dt>
        <dd>{value}</dd>
      </>
    ) : null;

  const excursion = item.kind === 'excursion';
  const mayHaveOwn = takesPart && (!excursion || attending);
  return (
    <Dialog
      title={item.title}
      onClose={shell.closeDialog}
      footer={
        <>
          {organizer && (
            <>
              <Button icon="trash-2" kind="ghost danger" disabled={!online} onClick={removeItem}>
                {tt.common.delete}
              </Button>
              <Button
                icon="pencil"
                disabled={!online}
                onClick={() =>
                  shell.openDialog(
                    <ItemForm item={item} firstDay={dayOf(item.startsAt, item.timeZone)} />,
                  )
                }
              >
                {t.edit}
              </Button>
            </>
          )}
          {excursion && (
            <Button
              icon="plus"
              disabled={detail.state === 'archive'}
              onClick={() =>
                shell.newExpense(
                  excursionExpense(
                    item,
                    detail.participants.map((p) => p.personId),
                  ),
                )
              }
            >
              {t.addExpense}
            </Button>
          )}
          <Button kind="primary" onClick={shell.closeDialog}>
            {tt.common.close}
          </Button>
        </>
      }
    >
      <div className="stack">
        {mine ? (
          <div className="stack" style={{ gap: 8 }}>
            <Button kind="primary large full" icon="ticket" onClick={() => open(mine)}>
              {tt.program.show(mine.title)}
            </Button>
            {/* After signing off from an excursion the personal document stays, but nothing replaces it (F6.6). */}
            {mayHaveOwn && (
              <div className="row">
                <UploadButton
                  label={t.replaceLabel(mine.title)}
                  icon="refresh-cw"
                  text={t.replace}
                  kind="sm"
                  disabled={!online}
                  onFile={send(shell.me.id, personalTitle(item.kind))}
                />
              </div>
            )}
          </div>
        ) : (
          // The row keeps its place when somebody signs up for an excursion (N8).
          takesPart && (
            <div className="row">
              <UploadButton
                label={t.uploadOwn}
                icon="upload"
                text={t.uploadOwn}
                kind="sm"
                disabled={!online || !mayHaveOwn}
                onFile={send(shell.me.id, personalTitle(item.kind))}
              />
            </div>
          )
        )}
        <dl className="profile">
          {row(t.when, whenText(item))}
          {row(t.zone, zoneNote)}
          {row(t.place, item.place)}
          {row(t.flightNo, item.flightNo)}
          {row(t.booking, item.bookingNo)}
          {row(t.cost, item.cost && t.costPerPerson(item.cost))}
          {row(t.note, item.note)}
        </dl>
        {excursion && (
          <div className="stack" style={{ gap: 8 }}>
            <b>{t.whoGoing}</b>
            {takesPart && (
              <Choice
                name={t.signup}
                value={(wish && wish.from === attending ? wish.value : attending) ? 'yes' : 'no'}
                options={[
                  ['yes', t.going],
                  ['no', t.notGoing],
                ]}
                disabled={!online}
                onChange={(v) => void sign(v)}
              />
            )}
            <span className="people">
              {item.attendees.map((id) => (
                <Initials key={id} name={names.get(id) ?? ''} initials={initialsOf(id)} />
              ))}
              {item.attendees.length === 0 && <span className="ui-note">{t.nobody}</span>}
            </span>
          </div>
        )}
        <div className="stack" style={{ gap: 8 }}>
          <b>{t.shared}</b>
          <ul className="list">
            {shared.map((d) => (
              <li key={d.id}>
                <button className="button-row" onClick={() => open(d)}>
                  <Icon name="file-text" size={18} />
                  <span className="center">
                    <b>{d.title}</b>
                  </span>
                  <span className="ui-note">{d.type === 'application/pdf' ? t.pdf : t.image}</span>
                  {stored.has(d.sha256) && (
                    <span className="ui-badge ui-badge--ok">{t.onDevice}</span>
                  )}
                </button>
                {organizer && (
                  <Button
                    icon="trash-2"
                    kind="ghost icon"
                    label={t.deleteDocument(d.title)}
                    disabled={!online}
                    onClick={() => removeDocument(d)}
                  />
                )}
              </li>
            ))}
            {shared.length === 0 && (
              <li>
                <span className="ui-note">{tt.program.documents.noneShared}</span>
              </li>
            )}
          </ul>
          {organizer && (
            <div className="row">
              <UploadButton
                label={t.uploadSharedLabel}
                icon="upload"
                text={t.uploadShared}
                kind="sm"
                disabled={!online}
                onFile={send(undefined, '')}
              />
            </div>
          )}
        </div>
        {organizer && listed.length > 0 && (
          <div className="stack" style={{ gap: 8 }}>
            <b>{t.perPerson}</b>
            <ul className="list">
              {listed.map((id) => {
                const document = personal(id);
                return (
                  <li key={id}>
                    <Initials name={names.get(id)!} initials={initialsOf(id)} missing={!document} />
                    <span className="center">
                      <b>{names.get(id)}</b>
                      {document && <span className="ui-note">{document.title}</span>}
                    </span>
                    {document ? (
                      <span className="ui-badge ui-badge--ok">
                        <Icon name="check" />
                        {t.ready}
                      </span>
                    ) : (
                      <span className="ui-badge ui-badge--warn">{t.missing}</span>
                    )}
                    {document && (
                      <Button
                        icon="file-text"
                        kind="ghost icon"
                        label={t.showOf(document.title, names.get(id) ?? '')}
                        onClick={() => open(document)}
                      />
                    )}
                    <UploadButton
                      label={t.personal(
                        personalTitle(item.kind),
                        names.get(id) ?? '',
                        Boolean(document),
                      )}
                      icon={document ? 'refresh-cw' : 'upload'}
                      kind="icon ghost"
                      disabled={!online || (excursion && !item.attendees.includes(id))}
                      onFile={send(id, personalTitle(item.kind))}
                    />
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </Dialog>
  );
}
