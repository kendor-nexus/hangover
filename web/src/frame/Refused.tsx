import { mutationSchema, type MutationType } from '@hangover/shared';
import { copy } from '../clipboard.ts';
import { texts, useT } from '../i18n/index.tsx';
import { orderTexts } from '../modules/index.ts';
import type { OrderText, Refused } from '../sync/local.ts';
import { discardRefused, useSync } from '../sync/sync.ts';
import { Button, Dialog, Icon } from '../ui.tsx';
import { useShell } from './shell.ts';

// Orders the server refused stay on the device with their reason and content until the person
// discards them (F10.8, docs/03-arch.md, Sync).

function textOf(entry: Refused, name: (personId: string) => string) {
  const order = mutationSchema.safeParse(entry);
  if (!order.success) return { title: texts().frame.refused.entry, lines: [], picture: undefined };
  const describe = orderTexts[order.data.type] as OrderText<MutationType>;
  return describe(order.data.payload, name);
}

/**
 * Text of a stored reason: a code is read in the current language, a text stored before the
 * codes (German) is shown as it is.
 */
function reasonText(reason: string): string {
  const reasons: Record<string, string> = texts().sync.reasons;
  return Object.hasOwn(reasons, reason) ? reasons[reason]! : reason;
}

/** Note above the page while refused entries wait to be seen. */
export function RefusedNote() {
  const t = useT();
  const shell = useShell();
  const { refused } = useSync();
  if (!refused.length) return null;
  return (
    <div className="ui-banner">
      <Icon name="triangle-alert" />
      <span className="ui-banner__text">{t.frame.refused.note(refused.length)}</span>
      <Button kind="sm" onClick={() => shell.openDialog(<RefusedDialog />)}>
        {t.frame.refused.view}
      </Button>
    </div>
  );
}

/** Refused entries with reason and content, to copy and then discard. */
function RefusedDialog() {
  const t = useT();
  const shell = useShell();
  const { refused } = useSync();
  const name = (personId: string) =>
    shell.persons.find((p) => p.id === personId)?.name ?? t.frame.refused.formerPerson;
  return (
    <Dialog title={t.frame.refused.title} onClose={shell.closeDialog}>
      {refused.length === 0 ? (
        <p className="quiet">{t.frame.refused.allDiscarded}</p>
      ) : (
        <ul className="list refused">
          {refused.map((entry) => {
            const text = textOf(entry, name);
            const weekend = shell.weekends.find((w) => w.id === entry.weekendId)?.title;
            const content = [
              text.title,
              ...text.lines,
              ...(weekend ? [t.frame.refused.weekend(weekend)] : []),
            ];
            return (
              <li key={entry.id} className="stack">
                <b>{text.title}</b>
                <span className="ui-field__error">{reasonText(entry.reason)}</span>
                {text.lines.length > 0 && <pre className="content">{text.lines.join('\n')}</pre>}
                {text.picture && (
                  <img className="picture" src={text.picture} alt={t.frame.refused.receipt} />
                )}
                <div className="row">
                  <Button
                    kind="sm"
                    icon="copy"
                    onClick={() =>
                      void copy(
                        content.join('\n'),
                        shell.toast,
                        t.frame.refused.copied,
                        t.frame.refused.copyFailed,
                      )
                    }
                  >
                    {t.frame.refused.copy}
                  </Button>
                  <Button
                    kind="sm danger"
                    icon="trash-2"
                    onClick={() => void discardRefused(entry.id)}
                  >
                    {t.frame.refused.discard}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
