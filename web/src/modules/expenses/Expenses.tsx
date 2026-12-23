import { useMemo, useState, useSyncExternalStore } from 'react';
import {
  can,
  categoryLines,
  currentLang,
  deletedPaymentIds,
  formatDate,
  formatMoney,
  ledger as ledgerOf,
  settlementPaymentId,
  type ExpensesOverview,
  type Ledger,
  type WeekendDetail,
} from '@hangover/shared';
import { api } from '../../api.ts';
import { CloseWeekendDialog } from '../../frame/WeekendDialogs.tsx';
import { NoWeekend } from '../../frame/NoWeekend.tsx';
import { initialsFor, useShell } from '../../frame/shell.ts';
import { useT } from '../../i18n/index.tsx';
import type { Queued } from '../../sync/local.ts';
import { Button, Card, Choice, Empty, Icon, Initials, PageHead } from '../../ui.tsx';
import { ExpenseDialog } from './ExpenseDialog.tsx';
import { HistoryDialog, PaymentDialog, PersonDialog } from './dialogs.tsx';
import { categoryIcon, expensesOf, mayChangePayment, money, balanceClass } from './format.ts';

type Tab = 'balances' | 'list' | 'settle' | 'costs';

const WIDE = '(min-width: 1024px)';
const subscribeWide = (listener: () => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
};
/** From 1024 px the balances stand on the right all the time (N6, UI draft). */
const useWide = () => useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches);

/** Ledger of the weekend in the local state, the same rules as on the server (F7.2, D4). */
function useLedger(): {
  part: ExpensesOverview;
  ledger: Ledger;
  detail: WeekendDetail;
} | null {
  const { detail, modules } = useShell();
  const part = expensesOf(modules);
  const ledger = useMemo(
    () => (part && detail ? ledgerOf(part, detail.participants) : null),
    [part, detail],
  );
  return part && detail && ledger ? { part, ledger, detail } : null;
}

function Balances({
  part,
  ledger,
  detail,
}: {
  part: ExpensesOverview;
  ledger: Ledger;
  detail: WeekendDetail;
}) {
  const shell = useShell();
  const t = useT().expenses;
  return (
    <Card title={t.balances.title}>
      <ul className="list">
        {detail.participants.map((p) => {
          const balance = ledger.balances.get(p.personId) ?? 0;
          return (
            <li key={p.personId}>
              <button
                type="button"
                className="button-row"
                onClick={() =>
                  shell.openDialog(
                    <PersonDialog
                      personId={p.personId}
                      name={p.name}
                      part={part}
                      ledger={ledger}
                    />,
                  )
                }
              >
                <Initials name={p.name} initials={initialsFor(shell, p.name)} />
                <span className="center">
                  <b>{p.name}</b>
                </span>
                <span className={`ui-num ${balanceClass(balance)}`}>{money(balance)}</span>
                <Icon name="chevron-right" />
              </button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** Expenses and payments, newest first, with «not yet transferred» and «Rate missing» (F7.5, F10.2). */
function Entries({
  part,
  ledger,
  detail,
}: {
  part: ExpensesOverview;
  ledger: Ledger;
  detail: WeekendDetail;
}) {
  const shell = useShell();
  const all = useT().expenses;
  const t = all.entries;
  const names = new Map(detail.participants.map((p) => [p.personId, p.name]));
  const pending = new Set(
    shell.pending.flatMap((q) =>
      q.type === 'expenses.expense' || q.type === 'expenses.receipt'
        ? [q.type === 'expenses.expense' ? q.payload.id : q.payload.expenseId]
        : q.type === 'expenses.payment'
          ? [q.payload.id]
          : [],
    ),
  );
  const entries = [
    ...part.expenses.map((e) => ({ kind: 'expense' as const, date: e.date, order: e.seq, e })),
    ...part.payments.map((p) => ({ kind: 'payment' as const, date: p.date, order: 0, p })),
  ].sort((a, b) => (a.date === b.date ? b.order - a.order : a.date < b.date ? 1 : -1));
  const archived = detail.state === 'archive';
  if (!entries.length) {
    return (
      <Card>
        <Empty icon="wallet" title={t.emptyTitle} text={t.emptyText}>
          {!archived && (
            <Button kind="primary" icon="plus" onClick={() => shell.openDialog(<ExpenseDialog />)}>
              {all.page.newExpense}
            </Button>
          )}
        </Empty>
      </Card>
    );
  }
  const status = (id: string, date: string) => (pending.has(id) ? t.notSent : formatDate(date));
  return (
    <Card
      title={t.title}
      right={
        <Button
          icon="clock"
          kind="ghost sm"
          onClick={() => shell.openDialog(<HistoryDialog history={part.history} />)}
        >
          {t.history}
        </Button>
      }
    >
      <ul className="list">
        {entries.map((entry) => {
          if (entry.kind === 'payment') {
            const p = entry.p;
            return (
              <li key={p.id}>
                <button
                  type="button"
                  className="button-row"
                  onClick={() => shell.openDialog(<PaymentDialog payment={p} />)}
                >
                  <Icon name="arrow-right-left" size={18} />
                  <span className="center">
                    <b>{t.paymentTo(names.get(p.toId) ?? '')}</b>
                    <span className="ui-note single-line truncate">
                      {names.get(p.fromId)} · {status(p.id, p.date)}
                    </span>
                  </span>
                  <span className="ui-num">{money(p.amount)}</span>
                </button>
              </li>
            );
          }
          const e = entry.e;
          const chf = ledger.chf.get(e.id);
          const payer =
            e.payers.length > 1 ? t.several : (names.get(e.payers[0]?.personId ?? '') ?? '');
          return (
            <li key={e.id}>
              <button
                type="button"
                className="button-row"
                onClick={() => shell.openDialog(<ExpenseDialog expenseId={e.id} />)}
              >
                <Icon name={categoryIcon(part, e.category)} size={18} />
                <span className="center">
                  <b>{e.title}</b>
                  <span className="ui-note single-line truncate">
                    {payer} · {status(e.id, e.date)}
                    {e.receipts.length > 0 ? ` · ${t.receipt}` : ''}
                  </span>
                </span>
                <span className="ui-num amount">
                  {chf ? money(chf.total) : t.rateMissing}
                  <span className="ui-note">
                    {e.currency === 'CHF' ? ' ' : formatMoney(e.amount, e.currency)}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/**
 * Payments whose deletion waits in the queue of this device: their entry «deleted» is not in the
 * history yet, but the server has it before any later order, so their ids are never given again
 * (F10.9). The queue outlives the tab and a reload, and its order leaves it with the state that
 * carries the entry, so device and server skip the same ids.
 */
const droppedOf = (pending: readonly Queued[]) =>
  pending.flatMap((q) => (q.type === 'expenses.payment.delete' ? [q.payload.id] : []));

/** Settlement payments with the id their booking gets, the same on every device (F7.20). */
const planOf = (
  weekendId: string,
  ledger: Ledger,
  part: ExpensesOverview,
  dropped: readonly string[],
) => {
  const deleted = [...deletedPaymentIds(part.history), ...dropped];
  return ledger.transfers.map((t) => ({
    ...t,
    id: settlementPaymentId(weekendId, t, part.payments, deleted),
  }));
};

/**
 * Settlement payments to tick off (F7.16, F7.8). The list stays as it was when the tab opened, so
 * ticking moves nothing (N8); a ticked payment is booked, unticking deletes it again, and ticked
 * once more the line books under a new id (F10.9). A line ticked on another device shows as ticked
 * while its payment keeps the line's pair and amount; lines the settlement no longer has are locked
 * until the list is calculated anew (F7.20).
 */
function Settle({
  part,
  ledger,
  detail,
}: {
  part: ExpensesOverview;
  ledger: Ledger;
  detail: WeekendDetail;
}) {
  const shell = useShell();
  const tx = useT().expenses.settle;
  const dropped = droppedOf(shell.pending);
  const [plan, setPlan] = useState(() => planOf(detail.id, ledger, part, dropped));
  const now = planOf(detail.id, ledger, part, dropped);
  const booked = new Map(part.payments.map((p) => [p.id, p]));
  type Line = (typeof plan)[number];
  /** The line as the settlement has it now, with the id a tick books now. */
  const currentOf = (t: Line) =>
    now.find((n) => n.from === t.from && n.to === t.to && n.amount === t.amount);
  /**
   * The payment that ticks the line off: the one with its id, as long as it still has the line's
   * pair and amount; moved to another payee or amount it no longer does (F7.8, F7.20).
   */
  const paymentOf = (t: Line) => {
    const payment = booked.get(t.id);
    return payment &&
      payment.fromId === t.from &&
      payment.toId === t.to &&
      payment.amount === t.amount
      ? payment
      : undefined;
  };
  const outdated = (t: Line) => !paymentOf(t) && !currentOf(t);
  const changed = plan.length ? plan.some(outdated) : now.length > 0;
  const anew = (
    <button type="button" className="text-button" onClick={() => setPlan(now)}>
      {tx.recalc}
    </button>
  );
  const missing = part.expenses.filter((e) => ledger.missingRate.includes(e.id));
  const names = new Map(detail.participants.map((p) => [p.personId, p.name]));
  const off = !shell.online || detail.state === 'archive';
  const base = `/api/weekends/${detail.id}/expenses`;
  const download = (kind: 'pdf' | 'xlsx', text: string) =>
    off ? (
      <Button icon="download" disabled>
        {text}
      </Button>
    ) : (
      <a className="ui-btn" href={`${base}/export.${kind}?lang=${currentLang()}`} download>
        <Icon name="download" />
        {text}
      </a>
    );
  return (
    <div className="stack">
      <Card title={tx.title}>
        {plan.length ? (
          <>
            <ul className="list">
              {plan.map((t) => {
                const payment = paymentOf(t);
                const done = payment !== undefined;
                const old = outdated(t);
                const locked =
                  off || old || (done && !mayChangePayment(shell.actor, detail, payment));
                // Keyed by pair and amount, not by the id a new tick changes, so the row keeps its
                // focus; every step of the settlement clears its debtor or its creditor, so a
                // pair comes at most once.
                return (
                  <li
                    key={`${t.from} ${t.to} ${t.amount}`}
                    className={done ? 'ticked-off' : old ? 'outdated' : ''}
                  >
                    <label className="ui-check settlement">
                      <input
                        type="checkbox"
                        checked={done}
                        disabled={locked}
                        onChange={(event) => {
                          if (event.target.checked) {
                            const id = currentOf(t)?.id ?? t.id;
                            if (id !== t.id) setPlan(plan.map((p) => (p === t ? { ...p, id } : p)));
                            shell.save('expenses.settle', {
                              id,
                              fromId: t.from,
                              toId: t.to,
                              amount: t.amount,
                            });
                            shell.toast(tx.booked);
                          } else {
                            shell.save('expenses.payment.delete', { id: t.id });
                            shell.toast(tx.removed);
                          }
                        }}
                      />
                      <span className="center">
                        {tx.fromTo(names.get(t.from) ?? '', names.get(t.to) ?? '')}
                      </span>
                      <span className="ui-num">{money(t.amount)}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
            <p className="ui-note gap">
              {changed ? (
                <>
                  {tx.changed} {anew}
                </>
              ) : (
                tx.hint
              )}
            </p>
          </>
        ) : (
          <Empty icon="check" title={tx.allSettled} text={changed ? tx.changed : tx.noneNeeded}>
            {changed && anew}
          </Empty>
        )}
      </Card>
      <Card title={tx.summary}>
        <div className="stack">
          <p className="quiet">{tx.summaryText}</p>
          <div className="row">
            {download('pdf', useT().expenses.page.pdf)}
            {download('xlsx', tx.excel)}
          </div>
        </div>
      </Card>
      {detail.state === 'settlement' && can(shell.actor, 'weekend.close', detail.role, false) && (
        <Card title={tx.closeTitle}>
          <div className="stack">
            <p className="quiet">
              {missing.length
                ? tx.missingRates(
                    missing
                      .map((e) => `${e.title} (${formatMoney(e.amount, e.currency)})`)
                      .join(', '),
                  )
                : tx.closeText}
            </p>
            <div>
              <Button
                icon="lock"
                disabled={!shell.online || missing.length > 0}
                onClick={() => shell.openDialog(<CloseWeekendDialog weekendId={detail.id} />)}
              >
                {tx.closeTitle}
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

/** Total of the weekend by persons or categories (F7.9). */
function Costs({
  part,
  ledger,
  detail,
}: {
  part: ExpensesOverview;
  ledger: Ledger;
  detail: WeekendDetail;
}) {
  const t = useT().expenses.costs;
  const [by, setBy] = useState<'persons' | 'categories'>('persons');
  // Categories differing only in capitalization form one line, expenses without one a line of
  // their own, so the lines add up to the total (F7.9).
  const rows =
    by === 'persons'
      ? detail.participants.map((p) => [p.name, ledger.byPerson.get(p.personId) ?? 0] as const)
      : categoryLines(part, ledger.chf).map(
          (line) => [line.name ?? t.noCategory, line.amount] as const,
        );
  const max = Math.max(1, ...rows.map(([, amount]) => amount));
  const percent = (amount: number) =>
    ledger.total ? Math.round((amount / ledger.total) * 100) : 0;
  return (
    <Card title={t.title}>
      <div className="ui-tile__value total">{money(ledger.total)}</div>
      <Choice
        name={t.split}
        options={[
          ['persons', t.persons],
          ['categories', t.categories],
        ]}
        value={by}
        onChange={setBy}
      />
      <ul className="bar">
        {rows.map(([name, amount], i) => (
          <li key={`${i} ${name}`} title={t.barTitle(name, percent(amount))}>
            <div className="row">
              <span>{name}</span>
              <span className="ui-num right">{money(amount)}</span>
              <span className="ui-num ui-note percent">{percent(amount)} %</span>
            </div>
            <div className="track">
              <span style={{ width: `${(amount / max) * 100}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Notices of own changes another person overwrote (F10.5). */
function Notices({ part, weekendId }: { part: ExpensesOverview; weekendId: string }) {
  const shell = useShell();
  const t = useT().expenses.page;
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const open = part.notices.filter((n) => !closed.has(n.id));
  if (!open.length) return null;
  return (
    <div className="stack">
      {open.map((n) => (
        <div key={n.id} className="ui-banner">
          <Icon name="triangle-alert" />
          <span className="ui-banner__text">{t.overwritten(n.byName, n.title)}</span>
          <Button
            icon="x"
            kind="ghost icon sm"
            label={t.closeNotice}
            onClick={() => {
              setClosed(new Set([...closed, n.id]));
              if (shell.online) {
                void api('DELETE', `/api/weekends/${weekendId}/expenses/notices/${n.id}`).then(
                  () => shell.refresh(),
                  () => undefined,
                );
              }
            }}
          />
        </div>
      ))}
    </div>
  );
}

/** Ausgaben: balances, entries with history, settlement and costs (F7, F10.2). */
export function Expenses() {
  const shell = useShell();
  const t = useT().expenses.page;
  const wide = useWide();
  const [chosen, setChosen] = useState<Tab>('balances');
  const data = useLedger();
  const { current } = shell;
  // While the weekend loads nothing appears that would jump away (N8).
  if (!data) {
    if (current) return null;
    return (
      <>
        <PageHead title={t.title} lead={t.lead} />
        <NoWeekend icon="wallet" text={t.noWeekend} />
      </>
    );
  }
  const { part, ledger, detail } = data;
  const archived = detail.state === 'archive';
  const tab: Tab = wide && chosen === 'balances' ? 'list' : chosen;
  const tabs: [Tab, string][] = (
    [
      ['balances', t.tabs.balances],
      ['list', t.tabs.list],
      ['settle', t.tabs.settle],
      ['costs', t.tabs.costs],
    ] as [Tab, string][]
  ).filter(([id]) => !(wide && id === 'balances'));
  const main =
    tab === 'balances' ? (
      <Balances part={part} ledger={ledger} detail={detail} />
    ) : tab === 'list' ? (
      <Entries part={part} ledger={ledger} detail={detail} />
    ) : tab === 'settle' ? (
      <Settle key={detail.id} part={part} ledger={ledger} detail={detail} />
    ) : (
      <Costs part={part} ledger={ledger} detail={detail} />
    );
  return (
    <>
      <PageHead
        title={t.title}
        lead={t.lead}
        actions={
          <>
            <Button
              kind="primary"
              icon="plus"
              disabled={archived}
              onClick={() => shell.openDialog(<ExpenseDialog />)}
            >
              {t.newExpense}
            </Button>
            <Button
              icon="arrow-right-left"
              disabled={archived || !shell.online}
              onClick={() => shell.openDialog(<PaymentDialog />)}
            >
              {t.newPayment}
            </Button>
          </>
        }
      />
      <Notices part={part} weekendId={detail.id} />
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
            {label}
          </button>
        ))}
      </div>
      {wide ? (
        <div className="columns columns--main">
          <div className="stack">{main}</div>
          <div className="stack">
            <Balances part={part} ledger={ledger} detail={detail} />
          </div>
        </div>
      ) : (
        main
      )}
    </>
  );
}

/** «My balance» on the overview with a quick way to a new expense (UI draft, Overview). */
export function MyBalance() {
  const shell = useShell();
  const t = useT().expenses.mine;
  const data = useLedger();
  if (!data || !data.detail.participants.some((p) => p.personId === shell.me.id)) return null;
  const balance = data.ledger.balances.get(shell.me.id) ?? 0;
  return (
    <Card
      title={t.title}
      right={
        <Button
          kind="sm"
          icon="plus"
          disabled={data.detail.state === 'archive'}
          onClick={() => shell.openDialog(<ExpenseDialog />)}
        >
          {t.expense}
        </Button>
      }
    >
      <div className={`ui-tile__value ${balanceClass(balance)}`}>{money(balance)}</div>
      <p className="ui-note">{balance > 0 ? t.gets : balance < 0 ? t.owes : t.even}</p>
    </Card>
  );
}
