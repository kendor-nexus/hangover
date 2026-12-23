import { useState, type ReactNode } from 'react';
import {
  formatAmount,
  parseAmount,
  uuidv7,
  type ExpensePayment,
  type ExpensesOverview,
  type HistoryEntry,
  type Ledger,
} from '@hangover/shared';
import { ConfirmDialog } from '../../frame/dialogs.tsx';
import { useShell } from '../../frame/shell.ts';
import { momentText } from '../../format.ts';
import { useT } from '../../i18n/index.tsx';
import { Button, Dialog, FormDialog } from '../../ui.tsx';
import {
  actionText,
  balanceClass,
  changeText,
  mayChangePayment,
  money,
  subjectText,
} from './format.ts';

/** Payment between two persons in francs (F7.13); own ones change, others only read. */
export function PaymentDialog({ payment }: { payment?: ExpensePayment }) {
  const shell = useShell();
  const { common, expenses } = useT();
  const t = expenses.payment;
  const detail = shell.detail;
  const people = detail?.participants ?? [];
  const me = shell.me.id;
  const firstOther = people.find((p) => p.personId !== me)?.personId ?? '';
  const [amountText, setAmountText] = useState(payment ? formatAmount(payment.amount) : '');
  const [from, setFrom] = useState(
    payment?.fromId ?? (people.some((p) => p.personId === me) ? me : ''),
  );
  const [to, setTo] = useState(payment?.toId ?? firstOther);
  const [error, setError] = useState('');
  if (!detail) return null;
  const editable = shell.online && (!payment || mayChangePayment(shell.actor, detail, payment));
  const id = payment?.id;
  const save = () => {
    const amount = parseAmount(amountText) ?? 0;
    if (amount <= 0) return setError(t.amountMissing);
    if (!from || !to || from === to) return setError(t.samePerson);
    shell.save('expenses.payment', {
      id: id ?? uuidv7(),
      fromId: from,
      toId: to,
      amount,
      ...(payment ? { date: payment.date } : {}),
    });
    shell.closeDialog();
  };
  const remove = () =>
    shell.openDialog(
      <ConfirmDialog
        title={t.deleteTitle}
        text={t.deleteText}
        action={common.delete}
        danger
        onConfirm={async () => {
          shell.save('expenses.payment.delete', { id: id! });
          shell.closeDialog();
          shell.toast(t.deleted);
        }}
      />,
    );
  const select = (label: string, value: string, set: (v: string) => void) => (
    <label className="ui-field">
      {label}
      <select
        className="ui-input"
        value={value}
        disabled={!editable}
        onChange={(event) => {
          set(event.target.value);
          setError('');
        }}
      >
        {people.map((p) => (
          <option key={p.personId} value={p.personId}>
            {p.name}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <FormDialog
      title={payment ? t.title : t.new}
      onClose={shell.closeDialog}
      submitLabel={common.save}
      readOnly={!editable}
      error={error}
      extra={
        payment && (
          <>
            <Button kind="danger" onClick={remove}>
              {common.delete}
            </Button>
            <span className="ui-spacer" />
          </>
        )
      }
      onSubmit={save}
    >
      <label className="ui-field">
        {t.amountChf}
        <input
          className="ui-input ui-num align-right"
          inputMode="decimal"
          placeholder="0.00"
          value={amountText}
          disabled={!editable}
          onChange={(event) => {
            setAmountText(event.target.value);
            setError('');
          }}
        />
      </label>
      <div className="ui-form__row">
        {select(t.from, from, setFrom)}
        {select(t.to, to, setTo)}
      </div>
    </FormDialog>
  );
}

/** History of expenses, payments and rates, newest first (F7.19). */
export function HistoryDialog({ history }: { history: readonly HistoryEntry[] }) {
  const shell = useShell();
  const t = useT().expenses.history;
  return (
    <Dialog title={t.title} onClose={shell.closeDialog}>
      <HistoryList
        history={history}
        line={(h) => t.line(h.personName, subjectText(h), actionText(h.action))}
      />
    </Dialog>
  );
}

/** Entries of a history with moment, line and changes (F7.19); `line` says who did what. */
export function HistoryList({
  history,
  line,
}: {
  history: readonly HistoryEntry[];
  line: (entry: HistoryEntry) => ReactNode;
}) {
  const t = useT().expenses.history;
  return history.length ? (
    <ul className="history">
      {history.map((h) => (
        <li key={h.id}>
          <span className="ui-note">
            {momentText(h.at)}
            {h.viaKey ? t.viaAi : ''}
          </span>
          <span>{line(h)}</span>
          {h.changes.length > 0 && (
            <span className="quiet">{h.changes.map(changeText).join('; ')}</span>
          )}
        </li>
      ))}
    </ul>
  ) : (
    <p className="ui-note">{t.none}</p>
  );
}

/** Balance of a person with her paid expenses, payments and shares (F7.15). */
export function PersonDialog({
  personId,
  name,
  part,
  ledger,
}: {
  personId: string;
  name: string;
  part: ExpensesOverview;
  ledger: Ledger;
}) {
  const shell = useShell();
  const t = useT().expenses.person;
  const people = new Map(shell.detail?.participants.map((p) => [p.personId, p.name]) ?? []);
  const balance = ledger.balances.get(personId) ?? 0;
  const paid = part.expenses.filter((e) => e.payers.some((p) => p.personId === personId));
  const shared = part.expenses.filter(
    (e) => ledger.chf.get(e.id) && e.shares.some((s) => s.personId === personId),
  );
  const payments = part.payments.filter((p) => p.fromId === personId || p.toId === personId);
  const row = (key: string, text: string, amount: string) => (
    <li key={key}>
      <span className="center">
        <b>{text}</b>
      </span>
      <span className="ui-num">{amount}</span>
    </li>
  );
  const section = (title: string, rows: ReactNode[]) => (
    <div>
      <b>{title}</b>
      {rows.length ? <ul className="list">{rows}</ul> : <p className="ui-note">{t.none}</p>}
    </div>
  );
  return (
    <Dialog title={name} onClose={shell.closeDialog}>
      <div className="stack">
        <div className="row">
          <span>{t.balance}</span>
          <span className={`ui-num right ${balanceClass(balance)}`}>{money(balance)}</span>
        </div>
        {section(
          t.paid,
          paid.map((e) => {
            const chf = ledger.chf.get(e.id);
            const own = chf?.payers.find((p) => p.personId === personId)?.amount;
            return row(e.id, e.title, own === undefined ? t.rateMissing : money(own));
          }),
        )}
        {section(
          t.payments,
          payments.map((p) =>
            row(
              p.id,
              p.fromId === personId
                ? t.toName(people.get(p.toId) ?? '')
                : t.fromName(people.get(p.fromId) ?? ''),
              money(p.amount),
            ),
          ),
        )}
        {section(
          t.involved,
          shared.map((e) =>
            row(
              e.id,
              e.title,
              money(ledger.chf.get(e.id)?.shares.find((s) => s.personId === personId)?.amount ?? 0),
            ),
          ),
        )}
      </div>
    </Dialog>
  );
}
