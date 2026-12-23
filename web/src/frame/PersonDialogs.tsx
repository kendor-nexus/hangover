import { useEffect, useRef, useState } from 'react';
import { can, type PersonListItem, type WeekendRole } from '@hangover/shared';
import { api } from '../api.ts';
import { copy } from '../clipboard.ts';
import { useT } from '../i18n/index.tsx';
import { Button, Choice, Dialog, FormDialog } from '../ui.tsx';
import { canShare } from './dialogs.tsx';
import { useShell } from './shell.ts';

type RoleChoice = WeekendRole | 'none';

/** New person or role of a person in the chosen weekend; name and flag only for the administrator. */
export function PersonDialog({ person }: { person?: PersonListItem }) {
  const t = useT();
  const shell = useShell();
  const { detail, actor } = shell;
  const admin = can(actor, 'person.manage', null, false);
  const before: RoleChoice = person
    ? (detail?.participants.find((p) => p.personId === person.id)?.role ?? 'none')
    : detail
      ? 'participant'
      : 'none';
  const organizers = can(actor, 'weekend.organizers', detail?.role ?? null, false);
  const [name, setName] = useState(person?.name ?? '');
  const [isAdmin, setIsAdmin] = useState(person?.isAdmin ?? false);
  const [role, setRole] = useState<RoleChoice>(before);

  const save = async () => {
    const trimmed = name.trim();
    if (admin) {
      if (!trimmed) return t.frame.persons.nameMissing;
      const same = (p: PersonListItem) =>
        p.name.localeCompare(trimmed, 'de-CH', { sensitivity: 'base' }) === 0;
      if (shell.persons.some((p) => p.id !== person?.id && same(p)))
        return t.frame.persons.nameTaken;
      if (person?.isAdmin && !isAdmin && shell.persons.filter((p) => p.isAdmin).length <= 1) {
        return t.frame.persons.adminRemains;
      }
    }
    let id = person?.id;
    let url: string | null = null;
    if (!person) {
      const created = await api<{ person: { id: string }; inviteUrl: string }>(
        'POST',
        '/api/persons',
        {
          name: trimmed,
          isAdmin,
        },
      );
      id = created.person.id;
      url = created.inviteUrl;
    } else if (admin && (trimmed !== person.name || isAdmin !== person.isAdmin)) {
      await api('PATCH', `/api/persons/${person.id}`, { name: trimmed, isAdmin });
    }
    if (detail && id && role !== before) {
      if (role === 'none') await api('DELETE', `/api/weekends/${detail.id}/participants/${id}`);
      else await api('PUT', `/api/weekends/${detail.id}/participants/${id}`, { role });
    }
    shell.refresh();
    if (url && id) {
      shell.openDialog(<InviteDialog personId={id} name={trimmed} url={url} />);
    } else {
      shell.closeDialog();
      shell.toast(t.frame.persons.saved);
    }
  };

  return (
    <FormDialog
      title={person ? person.name : t.frame.persons.newPerson}
      onClose={shell.closeDialog}
      submitLabel={t.common.save}
      failure={t.frame.persons.saveFailed}
      onSubmit={save}
    >
      {admin && (
        <label className="ui-field">
          {t.frame.persons.name}
          <input className="ui-input" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      {detail && (
        <div className="stack" style={{ gap: 6 }}>
          <span>{t.frame.persons.roleIn(detail.title)}</span>
          <Choice<RoleChoice>
            name={t.frame.persons.role}
            options={[
              ['none', t.frame.persons.notIn],
              ['participant', t.frame.persons.participant],
              ['organizer', t.frame.persons.organizer, !organizers],
            ]}
            value={role}
            onChange={setRole}
            disabled={!organizers && before === 'organizer'}
          />
        </div>
      )}
      {admin && (
        <label className="ui-check">
          <input type="checkbox" checked={isAdmin} onChange={(e) => setIsAdmin(e.target.checked)} />
          {t.frame.persons.administrator}
        </label>
      )}
      {/* The hint keeps its line from the start, so withdrawing the flag moves nothing (F11.7, N8). */}
      {admin && person?.isAdmin && (
        <span
          className="ui-field__hint admin-hint"
          style={{ visibility: isAdmin ? 'hidden' : 'visible' }}
        >
          {t.frame.persons.losesKeys(person.name)}
        </span>
      )}
    </FormDialog>
  );
}

/**
 * Invitation link of a person. The app keeps only its checksum, so it shows a link only right
 * after creating or replacing it (docs/02-spec-ui.html); replacing locks the old one, the
 * devices and the keys of the person (F1.4).
 */
export function InviteDialog({
  personId,
  name,
  url,
  invited = true,
}: {
  personId: string;
  name: string;
  url?: string;
  invited?: boolean;
}) {
  const t = useT();
  const shell = useShell();
  const [link, setLink] = useState(url ?? null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  // The question takes the place of the invitation and gets a dialog of its own. The focus moves
  // as when both were one: to «Cancel», and back from the question to «Replace link».
  const replace = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (asking) asked.current = true;
    else if (asked.current) replace.current?.focus();
  }, [asking]);
  const renew = async () => {
    setBusy(true);
    try {
      const result = await api<{ url: string }>('POST', `/api/persons/${personId}/invite`);
      shell.toast(invited || link ? t.frame.persons.linkReplaced : t.frame.persons.linkCreated);
      setLink(result.url);
      shell.refresh();
    } finally {
      setAsking(false);
      setBusy(false);
    }
  };
  if (asking) {
    return (
      <FormDialog
        title={t.frame.persons.replaceTitle}
        onClose={shell.closeDialog}
        onCancel={() => setAsking(false)}
        submitLabel={t.frame.persons.replace}
        danger
        plain
        focusCancel
        errorLine={false}
        onSubmit={renew}
      >
        <p>{t.frame.persons.replaceText(name)}</p>
      </FormDialog>
    );
  }
  return (
    <Dialog
      title={t.frame.persons.inviteFor(name)}
      onClose={shell.closeDialog}
      footer={
        link ? (
          <>
            <Button ref={replace} kind="danger" icon="refresh-cw" onClick={() => setAsking(true)}>
              {t.frame.persons.replaceLink}
            </Button>
            <span className="ui-spacer" />
            <Button
              icon="copy"
              kind={canShare() ? '' : 'primary'}
              onClick={() => void copy(link, shell.toast, t.frame.persons.linkCopied)}
            >
              {t.frame.persons.copy}
            </Button>
            {canShare() && (
              <Button
                icon="share-2"
                kind="primary"
                onClick={() => void navigator.share({ text: link }).catch(() => {})}
              >
                {t.frame.persons.share}
              </Button>
            )}
          </>
        ) : invited ? (
          <Button ref={replace} kind="danger" icon="refresh-cw" onClick={() => setAsking(true)}>
            {t.frame.persons.replaceLink}
          </Button>
        ) : (
          <Button kind="primary" icon="link" onClick={() => void renew()} disabled={busy}>
            {t.frame.persons.createLink}
          </Button>
        )
      }
    >
      {link ? (
        <div className="stack">
          <div className="code">{link}</div>
          <p className="quiet">{t.frame.persons.linkText(name)}</p>
        </div>
      ) : (
        <p className="quiet">
          {invited ? t.frame.persons.shownOnce(name) : t.frame.persons.noLink(name)}
        </p>
      )}
    </Dialog>
  );
}
