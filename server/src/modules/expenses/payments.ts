import { formatMoney, ledger, paymentFieldsSchema, settlementPaymentId } from '@hangover/shared';
import type { z } from 'zod';
import type { Context } from '../../core/context.ts';
import { conflict, invalid } from '../../core/errors.ts';
import { recordHistory } from '../../core/history.ts';
import { assertOpen, authorize, bumpVersion } from '../../core/weekends.ts';
import { getRow, run, transaction, type Database } from '../../db/database.ts';
import {
  changesBetween,
  deletedPayments,
  mayChange,
  memberOf,
  membersOf,
  wasDeleted,
  type Described,
  type Member,
  type PaymentRow,
} from './common.ts';
import { participantsOf, readExpenses, readPayments, readRates } from './overview.ts';

// Payments between two persons in francs (F7.13), also ticked settlement payments (F7.8). Every
// change writes the history in its transaction (F7.19).

export type PaymentData = z.output<typeof paymentFieldsSchema>;

const paymentRow = (db: Database, id: string) =>
  getRow<PaymentRow>(
    db,
    `SELECT ep.id, ep.weekend_id, f.person_id AS from_id, t.person_id AS to_id, ep.amount,
       ep.paid_on, ep.created_by
     FROM expense_payment ep
     JOIN participation f ON f.id = ep.from_participation
     JOIN participation t ON t.id = ep.to_participation
     WHERE ep.id = ?`,
    id,
  );

function describePayment(
  p: { fromId: string; toId: string; amount: number; date: string },
  members: Map<string, Member>,
): Described {
  return {
    from: members.get(p.fromId)?.name ?? '?',
    to: members.get(p.toId)?.name ?? '?',
    amount: formatMoney(p.amount, 'CHF', 'plain'),
    date: p.date,
  };
}

const paymentLabel = (d: Described) => `${d.from} → ${d.to}`;

/**
 * Enters or changes a payment between two persons in francs (F7.13). Own payments are the ones a
 * person entered or made. A change made before another person deleted the payment does not bring
 * it back (F10.9).
 */
export function savePayment(ctx: Context, weekendId: string, id: string, input: PaymentData): void {
  transaction(ctx.db, () => {
    const role = authorize(ctx, weekendId, 'expense.create');
    assertOpen(ctx.db, weekendId);
    if (input.fromId === input.toId) throw invalid('From and to are the same person');
    const existing = paymentRow(ctx.db, id);
    if (existing && existing.weekend_id !== weekendId) throw conflict('The id is taken');
    if (!existing && wasDeleted(ctx.db, weekendId, 'payment', id)) {
      throw conflict('The payment was deleted');
    }
    if (existing) mayChange(ctx, role, existing.created_by, [existing.from_id]);
    const members = membersOf(ctx.db, weekendId);
    const from = memberOf(members, input.fromId);
    const to = memberOf(members, input.toId);
    const date = input.date ?? ctx.today;
    const now = ctx.now.toISOString();
    const after = describePayment({ ...input, date }, members);
    if (existing) {
      run(
        ctx.db,
        `UPDATE expense_payment SET from_participation = ?, to_participation = ?, amount = ?,
           paid_on = ?, updated_at = ? WHERE id = ?`,
        from.participationId,
        to.participationId,
        input.amount,
        date,
        now,
        id,
      );
    } else {
      run(
        ctx.db,
        `INSERT INTO expense_payment (id, weekend_id, from_participation, to_participation, amount,
           paid_on, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        weekendId,
        from.participationId,
        to.participationId,
        input.amount,
        date,
        ctx.actor.personId,
        now,
        now,
      );
    }
    const before = existing
      ? describePayment(
          {
            fromId: existing.from_id,
            toId: existing.to_id,
            amount: existing.amount,
            date: existing.paid_on,
          },
          members,
        )
      : null;
    const changes = before ? changesBetween(before, after) : [];
    if (!existing || changes.length > 0) {
      recordHistory(ctx, {
        weekendId,
        action: existing ? 'updated' : 'created',
        subjectType: 'payment',
        subjectId: id,
        subjectLabel: paymentLabel(after),
        changes: existing ? changes : [{ field: 'amount', old: null, new: after.amount! }],
      });
    }
    bumpVersion(ctx.db, weekendId);
  });
}

/**
 * Books a ticked settlement payment at most once (F7.8, F7.20). A known id with the same pair and
 * amount comes from another device with the same state and changes nothing; with others the
 * payment was changed since and the tick is refused as a changed settlement. The ids of the pair's payments in the id keep a later
 * settlement of the same pair and amount from meeting a booked one. Otherwise the server calculates
 * the settlement itself and books only a payment equal to one of its transfers, with the id of that
 * transfer; any other amount, from an outdated settlement or a device that calculates differently,
 * is refused. The id never is one of a deleted payment, so a tick made before the deletion of the
 * payment it booked is refused as such (F10.9).
 */
export function settlePayment(
  ctx: Context,
  weekendId: string,
  id: string,
  input: Omit<PaymentData, 'date'>,
): void {
  transaction(ctx.db, () => {
    authorize(ctx, weekendId, 'expense.create');
    assertOpen(ctx.db, weekendId);
    const known = paymentRow(ctx.db, id);
    if (known) {
      if (known.weekend_id !== weekendId) throw conflict('The id is taken');
      // Moved to another pair or amount since: the tick comes from an older state and books nothing.
      if (
        known.from_id !== input.fromId ||
        known.to_id !== input.toId ||
        known.amount !== input.amount
      ) {
        throw conflict('The settlement has changed');
      }
      return;
    }
    const state = {
      expenses: readExpenses(ctx.db, weekendId),
      payments: readPayments(ctx.db, weekendId),
      rates: readRates(ctx.db, weekendId),
    };
    const { transfers } = ledger(state, participantsOf(ctx.db, weekendId));
    const fits = transfers.some(
      (t) =>
        t.from === input.fromId &&
        t.to === input.toId &&
        t.amount === input.amount &&
        settlementPaymentId(weekendId, t, state.payments, deletedPayments(ctx.db, weekendId)) ===
          id,
    );
    if (!fits && wasDeleted(ctx.db, weekendId, 'payment', id)) {
      throw conflict('The payment was deleted');
    }
    if (!fits) throw conflict('The settlement has changed');
    savePayment(ctx, weekendId, id, input);
  });
}

export function deletePayment(ctx: Context, weekendId: string, id: string): void {
  transaction(ctx.db, () => {
    const role = authorize(ctx, weekendId, 'expense.create');
    assertOpen(ctx.db, weekendId);
    const existing = paymentRow(ctx.db, id);
    if (!existing || existing.weekend_id !== weekendId) return;
    mayChange(ctx, role, existing.created_by, [existing.from_id]);
    const described = describePayment(
      {
        fromId: existing.from_id,
        toId: existing.to_id,
        amount: existing.amount,
        date: existing.paid_on,
      },
      membersOf(ctx.db, weekendId),
    );
    run(ctx.db, 'DELETE FROM expense_payment WHERE id = ?', id);
    recordHistory(ctx, {
      weekendId,
      action: 'deleted',
      subjectType: 'payment',
      subjectId: id,
      subjectLabel: paymentLabel(described),
      changes: [{ field: 'amount', old: described.amount!, new: null }],
    });
    bumpVersion(ctx.db, weekendId);
  });
}
