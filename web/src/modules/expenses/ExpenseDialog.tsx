import { useEffect, useState } from 'react';
import {
  buildExpense,
  ExpenseError,
  formatAmount,
  formatDate,
  formatRate,
  parseAmount,
  rescaleShares,
  setShare,
  shareFromPercent,
  toChf,
  uuidv7,
  type Expense,
  type ExpensePrefill,
  type ExpensesOverview,
  type Share,
  type WeekendDetail,
} from '@hangover/shared';
import { api } from '../../api.ts';
import { ConfirmDialog } from '../../frame/dialogs.tsx';
import { useShell } from '../../frame/shell.ts';
import { useT } from '../../i18n/index.tsx';
import {
  Button,
  CommitField,
  Dialog,
  FileButton,
  FormDialog,
  Icon,
  takeOnEnter,
} from '../../ui.tsx';
import { HistoryList } from './dialogs.tsx';
import { amountError, errorText, even, initialForm, type Form } from './expense-form.ts';
import { actionText, currencies, expensesOf, mayChangeExpense, money } from './format.ts';
import { receiptOf } from './receipt.ts';

/** Field that shows its value and takes a new one when left or on Enter (B11 inputs). */
function Field({
  value,
  label,
  disabled,
  hidden,
  onCommit,
}: {
  value: string;
  label: string;
  disabled?: boolean;
  hidden?: boolean;
  onCommit: (text: string) => void;
}) {
  return (
    <CommitField
      className="ui-input"
      inputMode="decimal"
      aria-label={label}
      disabled={disabled}
      style={{ visibility: hidden ? 'hidden' : 'visible' }}
      value={value}
      selectOnFocus
      onCommit={onCommit}
    />
  );
}

/**
 * Form of an expense (F7.1, F7.3, F7.10, F7.11, F7.12, F7.18): new, prefilled for an excursion
 * (F6.5), changeable when own, read only otherwise and in the archive (D6). Saves through the
 * queue, also without connection (F10.2).
 */
export function ExpenseDialog({
  expenseId,
  prefill,
}: {
  expenseId?: string;
  prefill?: ExpensePrefill;
}) {
  const shell = useShell();
  const t = useT().expenses.dialog;
  const part = expensesOf(shell.modules);
  const expense = part?.expenses.find((e) => e.id === expenseId);
  if (!shell.detail || !part) return null;
  if (expenseId && !expense) {
    // Deleted on another device while open: say so instead of closing without a word.
    const gone = part.history.find((h) => h.subjectId === expenseId && h.action === 'deleted');
    return (
      <Dialog title={t.goneTitle} onClose={shell.closeDialog}>
        <p>{gone ? t.goneBy(gone.personName, gone.subjectLabel) : t.gone}</p>
      </Dialog>
    );
  }
  return (
    <ExpenseForm
      key={expenseId ?? 'new'}
      detail={shell.detail}
      part={part}
      expense={expense}
      prefill={prefill}
    />
  );
}

function ExpenseForm({
  detail,
  part,
  expense,
  prefill,
}: {
  detail: WeekendDetail;
  part: ExpensesOverview;
  expense: Expense | undefined;
  prefill: ExpensePrefill | undefined;
}) {
  const shell = useShell();
  const { common, expenses } = useT();
  const t = expenses.dialog;
  const [id] = useState(() => expense?.id ?? uuidv7());
  const seq = expense?.seq ?? Math.max(0, ...part.expenses.map((e) => e.seq)) + 1;
  const offset = seq - 1;
  const [form, setForm] = useState(() =>
    initialForm(part, detail, shell.me.id, shell.today, expense, prefill, offset),
  );
  const [error, setError] = useState('');
  // Percent and amount per person only after «Split unequally», or when entered by hand before.
  const [split, setSplit] = useState(false);
  const [invalid, setInvalid] = useState<'title' | 'amount' | null>(null);
  // Version and history at opening: what others change meanwhile shows as a hint (F10.10).
  const historyIds = () => new Set(part.history.filter((h) => h.subjectId === id).map((h) => h.id));
  const [opened, setOpened] = useState(() => ({ version: detail.version, seen: historyIds() }));
  const changedBy = expense
    ? part.history.find(
        (h) => h.subjectId === id && !opened.seen.has(h.id) && h.personId !== shell.me.id,
      )
    : undefined;
  const reload = () => {
    setForm(initialForm(part, detail, shell.me.id, shell.today, expense, prefill, offset));
    setOpened({ version: detail.version, seen: historyIds() });
    setError('');
    setInvalid(null);
  };
  const [suggestion, setSuggestion] = useState<{
    key: string;
    rate: number | null;
    date: string;
  } | null>(null);
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());

  const editable = !expense || mayChangeExpense(shell.actor, detail, expense);
  const locked = !editable;
  const people = detail.participants;
  const nameOf = (personId: string) =>
    people.find((p) => p.personId === personId)?.name ?? t.formerPerson;
  const { amount, currency } = form;
  const found = part.rates.find((r) => r.currency === currency);
  const rate = found?.rateBillionths;
  const key = `${currency} ${form.date}`;
  const online = shell.online;

  // Without a rate of the weekend the form shows the one the server will store (F7.6).
  useEffect(() => {
    if (currency === 'CHF' || rate || !online) return;
    let current = true;
    api<{ rateBillionths: number; date: string }>(
      'GET',
      `/api/weekends/${detail.id}/expenses/rates/${currency}/suggestion?date=${form.date}`,
    ).then(
      (day) => current && setSuggestion({ key, rate: day.rateBillionths, date: day.date }),
      () => current && setSuggestion({ key, rate: null, date: form.date }),
    );
    return () => {
      current = false;
    };
  }, [currency, rate, online, detail.id, form.date, key]);

  const update = (patch: Partial<Form>) => {
    setForm((old) => ({ ...old, ...patch }));
    setError('');
  };
  const persons = form.shares.map((s) => s.person);
  const changeAmount = (next: number, text: string) => {
    const manual = form.shares.some((s) => s.manual);
    update({
      amount: next,
      amountText: text,
      shares:
        manual && form.amount > 0 && next > 0
          ? rescaleShares(form.shares, next, offset)
          : even(next, persons, offset),
    });
  };
  const setOne = (person: string, value: number) => {
    try {
      update({ shares: setShare(form.shares, person, value, offset) });
    } catch {
      setError(t.tooSmall);
    }
  };
  const toggleShare = (person: string, on: boolean) => {
    const next = on ? [...persons, person] : persons.filter((p) => p !== person);
    if (next.length === 0) return;
    update({ shares: even(amount, next, offset) });
  };
  const togglePayer = (person: string, on: boolean) => {
    if (on) return update({ payers: [...form.payers, person] });
    if (form.payers.length === 1) return;
    const further = { ...form.further };
    delete further[person];
    update({ payers: form.payers.filter((p) => p !== person), further });
  };
  const rest = amount - form.payers.slice(1).reduce((sum, p) => sum + (form.further[p] ?? 0), 0);

  const hint = (() => {
    if (currency === 'CHF') return '';
    const converted = (r: number) => (amount > 0 ? money(toChf(amount, currency, r)) : null);
    if (rate) return t.rate(formatRate(rate), converted(rate));
    if (!online) return t.noRateOffline;
    if (suggestion?.key !== key) return '';
    if (suggestion.rate === null) return t.noRate;
    return t.dailyRate(
      formatRate(suggestion.rate),
      formatDate(suggestion.date),
      converted(suggestion.rate),
    );
  })();

  const pendingPicture = (receiptId: string) => {
    const queued = shell.pending.find(
      (q) => q.type === 'expenses.receipt' && q.payload.id === receiptId,
    );
    return queued?.type === 'expenses.receipt'
      ? `data:${queued.payload.type};base64,${queued.payload.data}`
      : null;
  };
  const receipts = [
    ...(expense?.receipts ?? [])
      .filter((r) => !form.removed.includes(r.id))
      .map((r) => ({
        id: r.id,
        url: r.sha256
          ? `/api/weekends/${detail.id}/expenses/receipts/${r.id}/file`
          : pendingPicture(r.id),
      })),
    ...form.added.map((r) => ({ id: r.id, url: r.url })),
  ];
  const removeReceipt = (receiptId: string) =>
    form.added.some((r) => r.id === receiptId)
      ? update({ added: form.added.filter((r) => r.id !== receiptId) })
      : update({ removed: [...form.removed, receiptId] });

  const save = () => {
    const title = form.title.trim();
    if (!title || amount <= 0) {
      setInvalid(!title ? 'title' : 'amount');
      return setError(!title ? t.titleMissing : t.amountMissing);
    }
    setInvalid(null);
    const category = form.own !== null ? form.own.trim() || null : form.category || null;
    const payload = {
      id,
      title,
      date: form.date,
      amount,
      currency,
      category,
      programItemId: expense?.programItemId ?? prefill?.programItemId ?? null,
      payers: form.payers.map((personId, i) =>
        i === 0 ? { personId } : { personId, amount: form.further[personId] ?? 0 },
      ),
      shares: form.shares.map((s) =>
        s.manual
          ? { personId: s.person, amount: s.amount, changed: s.changed }
          : { personId: s.person },
      ),
    };
    try {
      buildExpense(payload, seq);
    } catch (problem) {
      if (!(problem instanceof ExpenseError)) throw problem;
      return setError(
        problem.code === 'payers_exceed'
          ? t.payersExceed(money(problem.difference, currency))
          : errorText(problem.code),
      );
    }
    // The version of the opening lets the server notice what this overwrites (F10.5, F10.10).
    shell.save('expenses.expense', payload, opened.version);
    for (const r of form.added) {
      shell.save('expenses.receipt', { id: r.id, expenseId: id, type: r.type, data: r.data });
    }
    for (const receiptId of form.removed) shell.save('expenses.receipt.delete', { id: receiptId });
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
          shell.save('expenses.expense.delete', { id });
          shell.closeDialog();
          shell.toast(t.deleted);
        }}
      />,
    );

  const history = part.history.filter((h) => h.subjectId === id);
  const total = amount;
  const unequal = split || form.shares.some((s) => s.manual);
  const percentOf = (share: Share) =>
    `${Math.round(total > 0 ? (share.amount / total) * 100 : 100 / (persons.length || 1))} %`;

  return (
    <FormDialog
      title={expense ? (locked ? expense.title : t.edit) : t.new}
      onClose={shell.closeDialog}
      submitLabel={common.save}
      readOnly={locked}
      error={error}
      extra={
        expense && (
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
        {t.title}
        <input
          className="ui-input"
          value={form.title}
          disabled={locked}
          aria-invalid={invalid === 'title'}
          onChange={(event) => update({ title: event.target.value })}
        />
      </label>
      <div className="ui-form__row amount-row">
        <label className="ui-field">
          {t.amount}
          <input
            className="ui-input ui-num align-right"
            inputMode="decimal"
            placeholder="0.00"
            value={form.amountText}
            disabled={locked}
            aria-invalid={invalid === 'amount'}
            onChange={(event) => update({ amountText: event.target.value })}
            onFocus={(event) => event.currentTarget.select()}
            onBlur={() => {
              const text = form.amountText.trim();
              const next = parseAmount(text, currency);
              if (text && next === null) {
                setInvalid('amount');
                return setError(amountError(text, currency));
              }
              if (invalid === 'amount') setInvalid(null);
              changeAmount(next ?? 0, next ? formatAmount(next, currency) : '');
            }}
            onKeyDown={takeOnEnter}
          />
        </label>
        <label className="ui-field">
          {t.currency}
          <select
            className="ui-input"
            value={currency}
            disabled={locked}
            onChange={(event) => {
              const next = event.target.value;
              const text = form.amountText.trim();
              const parsed = parseAmount(text, next);
              // Further payers keep the number they show, now in the new currency.
              const further = Object.fromEntries(
                Object.entries(form.further).map(([person, minor]) => [
                  person,
                  parseAmount(formatAmount(minor, currency), next) ?? 0,
                ]),
              );
              setForm((old) => ({ ...old, currency: next, further }));
              changeAmount(parsed ?? 0, parsed ? formatAmount(parsed, next) : form.amountText);
              if (text && parsed === null) {
                setInvalid('amount');
                setError(amountError(text, next));
              }
            }}
          >
            {currencies(currency).map((code) => (
              <option key={code}>{code}</option>
            ))}
          </select>
        </label>
      </div>
      {/* On the phone the line holds two text lines; a tap shows the whole hint (N8). */}
      <p
        className="ui-note hint hint--rate"
        title={changedBy ? undefined : hint || undefined}
        onClick={() => !changedBy && hint && shell.toast(hint)}
      >
        {changedBy ? (
          <>
            <button type="button" className="text-button" onClick={reload}>
              {t.reload}
            </button>
            : {t.changedBy(changedBy.personName)}
          </>
        ) : (
          hint
        )}
      </p>
      <label className="ui-field">
        {t.paidBy}
        <select
          className="ui-input"
          value={form.several ? '*' : form.payers[0]}
          disabled={locked}
          onChange={(event) => {
            const value = event.target.value;
            update(
              value === '*'
                ? { several: true, payers: [form.payers[0]!], further: {} }
                : { several: false, payers: [value], further: {} },
            );
          }}
        >
          {people.map((p) => (
            <option key={p.personId} value={p.personId}>
              {p.name}
            </option>
          ))}
          <option value="*">{t.several}</option>
        </select>
      </label>
      <ul className="payers" hidden={!form.several}>
        {people.map((p) => {
          const paying = form.payers.includes(p.personId);
          const first = form.payers[0] === p.personId;
          return (
            <li key={p.personId}>
              <label className="ui-check">
                <input
                  type="checkbox"
                  checked={paying}
                  disabled={locked}
                  onChange={(event) => togglePayer(p.personId, event.target.checked)}
                />
                <span className="name truncate">{p.name}</span>
              </label>
              {first ? (
                <input
                  className="ui-input"
                  aria-label={t.amountOf(p.name)}
                  disabled
                  value={`${t.rest} ${formatAmount(rest, currency)}`}
                />
              ) : (
                <Field
                  label={t.amountOf(p.name)}
                  value={formatAmount(form.further[p.personId] ?? 0, currency)}
                  disabled={locked || !paying}
                  hidden={!paying}
                  onCommit={(text) => {
                    const value = parseAmount(text, currency);
                    if (value === null && text.trim()) {
                      return setError(amountError(text, currency));
                    }
                    update({ further: { ...form.further, [p.personId]: value ?? 0 } });
                  }}
                />
              )}
            </li>
          );
        })}
      </ul>
      <div className="ui-form__row pair-row">
        <label className="ui-field">
          {t.category}
          <select
            className="ui-input"
            value={form.own !== null ? '*' : form.category}
            disabled={locked}
            onChange={(event) =>
              event.target.value === '*'
                ? update({ own: '' })
                : update({ own: null, category: event.target.value })
            }
          >
            {[...new Set([...part.categories, ...(form.category ? [form.category] : [])])].map(
              (name) => (
                <option key={name}>{name}</option>
              ),
            )}
            <option value="*">{t.ownCategory}</option>
          </select>
        </label>
        <label className="ui-field">
          {t.date}
          <input
            className="ui-input"
            type="date"
            value={form.date}
            disabled={locked}
            onChange={(event) => event.target.value && update({ date: event.target.value })}
          />
        </label>
      </div>
      {form.own !== null && (
        <label className="ui-field">
          {t.newCategory}
          <input
            className="ui-input"
            value={form.own}
            maxLength={60}
            onChange={(event) => update({ own: event.target.value })}
          />
        </label>
      )}
      <div>
        <div className="row">
          <span className="ui-field">{t.for}</span>
          <span className="ui-spacer" />
          {unequal ? (
            <Button
              kind="ghost sm"
              disabled={locked}
              onClick={() => {
                setSplit(false);
                update({ shares: even(amount, persons, offset) });
              }}
            >
              {t.evenly}
            </Button>
          ) : (
            <Button kind="ghost sm" disabled={locked} onClick={() => setSplit(true)}>
              {t.unevenly}
            </Button>
          )}
        </div>
        <ul className={`shares${unequal ? '' : ' shares--simple'}`}>
          {people.map((p) => {
            const share = form.shares.find((s) => s.person === p.personId);
            return (
              <li key={p.personId}>
                <label className="ui-check">
                  <input
                    type="checkbox"
                    checked={Boolean(share)}
                    disabled={locked}
                    onChange={(event) => toggleShare(p.personId, event.target.checked)}
                  />
                  <span className="name truncate">{p.name}</span>
                </label>
                {unequal && (
                  <>
                    <Field
                      label={t.percentFor(p.name)}
                      value={share ? percentOf(share) : ''}
                      hidden={!share}
                      disabled={locked || !share || total <= 0}
                      onCommit={(text) => {
                        const percent = Number(text.replace(/[%\s]/g, '').replace(',', '.'));
                        if (!Number.isFinite(percent)) return;
                        // A negative percentage gets a message instead of an error (F7.3).
                        if (percent < 0) return setError(t.negativePercent);
                        setOne(p.personId, shareFromPercent(total, percent));
                      }}
                    />
                    <Field
                      label={t.amountFor(p.name)}
                      value={share ? formatAmount(share.amount, currency) : ''}
                      hidden={!share}
                      disabled={locked || !share || total <= 0}
                      onCommit={(text) => {
                        const value = parseAmount(text, currency);
                        if (value === null) return setError(amountError(text, currency));
                        setOne(p.personId, value);
                      }}
                    />
                  </>
                )}
              </li>
            );
          })}
        </ul>
        {form.shares
          .filter((s) => !people.some((p) => p.personId === s.person))
          .map((s) => (
            <p key={s.person} className="ui-note">
              {nameOf(s.person)}: {formatAmount(s.amount, currency)}
            </p>
          ))}
      </div>
      <div>
        <span className="ui-field caption">{t.receipt}</span>
        <div className="receipts">
          {receipts.map((r, i) => {
            const picture =
              r.url && !broken.has(r.id) ? (
                <img src={r.url} alt="" onError={() => setBroken(new Set([...broken, r.id]))} />
              ) : (
                <Icon name="file-text" size={40} />
              );
            return locked ? (
              <span key={r.id} className="receipt" aria-label={t.receiptN(i + 1)}>
                {picture}
              </span>
            ) : (
              <button
                key={r.id}
                type="button"
                className="receipt"
                aria-label={t.removeReceiptN(i + 1)}
                onClick={() => removeReceipt(r.id)}
              >
                {picture}
                <span>
                  <Icon name="x" size={14} />
                </span>
              </button>
            );
          })}
          {!locked && (
            <FileButton
              className="receipt receipt--new"
              label={t.addReceipt}
              accept="image/*"
              onFiles={([file]) => {
                if (!file) return;
                void receiptOf(file, uuidv7()).then((receipt) =>
                  receipt
                    ? setForm((old) => ({ ...old, added: [...old.added, receipt] }))
                    : setError(t.imageUnreadable),
                );
              }}
            >
              <Icon name="camera" size={22} />
              {t.capture}
            </FileButton>
          )}
        </div>
      </div>
      {expense && (
        <div>
          <span className="ui-field">{t.history}</span>
          <HistoryList
            history={history}
            line={(h) => (
              <>
                {h.personName}: {actionText(h.action)}
              </>
            )}
          />
        </div>
      )}
    </FormDialog>
  );
}
