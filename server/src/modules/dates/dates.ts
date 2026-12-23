import {
  dayOf,
  hasStarted,
  mayUnfixDate,
  uuidv7,
  type DateRange,
  type DatesOverview,
  type PollAnswer,
  type WeekendDetail,
} from '@hangover/shared';
import type { Context, ModuleProgress } from '../../core/context.ts';
import { conflict, forbidden, notFound } from '../../core/errors.ts';
import { recordHistory } from '../../core/history.ts';
import {
  assertOpen,
  authorize,
  bumpVersion,
  getWeekend,
  participationOf,
} from '../../core/weekends.ts';
import { allRows, getRow, run, transaction, type Database } from '../../db/database.ts';

type OptionRow = { id: string; starts_on: string; ends_on: string };

/** The date poll runs in the app and no date is fixed yet; returns the weekend. */
function openPoll(ctx: Context, weekendId: string): WeekendDetail {
  const weekend = getWeekend(ctx, weekendId);
  if (weekend.settings.datesMode !== 'app') throw conflict('The date is found outside the app');
  if (weekend.startsOn) throw conflict('The date is already fixed');
  return weekend;
}

function optionOf(db: Database, weekendId: string, optionId: string): OptionRow {
  const row = getRow<OptionRow>(
    db,
    'SELECT id, starts_on, ends_on FROM date_option WHERE id = ? AND weekend_id = ?',
    optionId,
    weekendId,
  );
  if (!row) throw notFound('Date proposal');
  return row;
}

/**
 * Who cancelled the fixed date and on which calendar day in the time zone TZ, while no date is
 * fixed again (F3.6). It comes from the history entry that unfixing writes (F3.5).
 */
function unfixedOf(ctx: Context, weekend: WeekendDetail): DatesOverview['unfixed'] {
  if (weekend.startsOn) return null;
  const row = getRow<{ at: string; name: string }>(
    ctx.db,
    `SELECT h.at, p.name FROM history_entry h JOIN person p ON p.id = h.person_id
     WHERE h.weekend_id = ? AND h.subject_type = 'date' AND h.action = 'deleted'
     ORDER BY h.at DESC, h.id DESC LIMIT 1`,
    weekend.id,
  );
  return row ? { by: row.name, on: dayOf(row.at, ctx.timeZone) } : null;
}

/** Proposals with the answers of all participants (F3.4), oldest start first. */
export function getDates(ctx: Context, weekendId: string): DatesOverview {
  const weekend = getWeekend(ctx, weekendId);
  const options = allRows<OptionRow>(
    ctx.db,
    'SELECT id, starts_on, ends_on FROM date_option WHERE weekend_id = ? ORDER BY starts_on, ends_on',
    weekendId,
  );
  const answers = allRows<{ option_id: string; person_id: string; answer: PollAnswer }>(
    ctx.db,
    `SELECT da.option_id, pa.person_id, da.answer FROM date_answer da
     JOIN participation pa ON pa.id = da.participation_id
     JOIN date_option o ON o.id = da.option_id
     WHERE o.weekend_id = ?`,
    weekendId,
  );
  const chosen = options.find(
    (o) => o.starts_on === weekend.startsOn && o.ends_on === weekend.endsOn,
  );
  return {
    options: options.map((o) => ({
      id: o.id,
      startsOn: o.starts_on,
      endsOn: o.ends_on,
      answers: answers
        .filter((a) => a.option_id === o.id)
        .map((a) => ({ personId: a.person_id, answer: a.answer })),
    })),
    chosenId: chosen?.id ?? null,
    unfixed: unfixedOf(ctx, weekend),
  };
}

/** Adds a proposal to the poll (F3.1). */
export function addOption(ctx: Context, weekendId: string, range: DateRange): DatesOverview {
  authorize(ctx, weekendId, 'dates.manage');
  openPoll(ctx, weekendId);
  try {
    run(
      ctx.db,
      'INSERT INTO date_option (id, weekend_id, starts_on, ends_on, created_at) VALUES (?, ?, ?, ?, ?)',
      uuidv7(ctx.now.getTime()),
      weekendId,
      range.startsOn,
      range.endsOn,
      ctx.now.toISOString(),
    );
  } catch (error) {
    if (String(error).includes('UNIQUE')) throw conflict('This proposal exists already');
    throw error;
  }
  bumpVersion(ctx.db, weekendId);
  return getDates(ctx, weekendId);
}

/** Deletes a proposal with its answers, as long as the poll runs. */
export function removeOption(ctx: Context, weekendId: string, optionId: string): DatesOverview {
  authorize(ctx, weekendId, 'dates.manage');
  openPoll(ctx, weekendId);
  optionOf(ctx.db, weekendId, optionId);
  transaction(ctx.db, () => {
    run(ctx.db, 'DELETE FROM date_option WHERE id = ?', optionId);
    bumpVersion(ctx.db, weekendId);
  });
  return getDates(ctx, weekendId);
}

/** Sets the own answer to a proposal (F3.2). */
export function answerOption(
  ctx: Context,
  weekendId: string,
  optionId: string,
  answer: PollAnswer,
): DatesOverview {
  authorize(ctx, weekendId, 'dates.answer');
  openPoll(ctx, weekendId);
  optionOf(ctx.db, weekendId, optionId);
  const participation = participationOf(ctx.db, weekendId, ctx.actor.personId);
  // The administrator outside the weekend reads it, but has no answer to give.
  if (!participation) throw forbidden();
  transaction(ctx.db, () => {
    run(
      ctx.db,
      `INSERT INTO date_answer (option_id, participation_id, answer) VALUES (?, ?, ?)
       ON CONFLICT (option_id, participation_id) DO UPDATE SET answer = excluded.answer`,
      optionId,
      participation,
      answer,
    );
    bumpVersion(ctx.db, weekendId);
  });
  return getDates(ctx, weekendId);
}

/**
 * Fixes a proposal as date of the weekend and ends the poll (F3.3). The modules listening to the
 * fixed date get the answers per person and react in the same transaction (F5.3).
 */
export function fixOption(ctx: Context, weekendId: string, optionId: string): WeekendDetail {
  authorize(ctx, weekendId, 'dates.manage');
  openPoll(ctx, weekendId);
  const option = optionOf(ctx.db, weekendId, optionId);
  transaction(ctx.db, () => {
    run(
      ctx.db,
      'UPDATE weekend SET starts_on = ?, ends_on = ? WHERE id = ?',
      option.starts_on,
      option.ends_on,
      weekendId,
    );
    bumpVersion(ctx.db, weekendId);
    const answers = allRows<{ person_id: string; answer: PollAnswer }>(
      ctx.db,
      `SELECT pa.person_id, da.answer FROM date_answer da
       JOIN participation pa ON pa.id = da.participation_id
       WHERE da.option_id = ?`,
      optionId,
    ).map((a) => ({ personId: a.person_id, answer: a.answer }));
    for (const hook of ctx.datesFixed ?? []) {
      hook(ctx, { weekendId, startsOn: option.starts_on, endsOn: option.ends_on, answers });
    }
  });
  return getWeekend(ctx, weekendId);
}

/**
 * Cancels the fixed date while the weekend is at the responses step, or at the destination step
 * with the destination finding outside the app (F3.5): the weekend has no date any more and the
 * poll runs again with its proposals and answers. The modules listening undo their reaction in
 * the same transaction, the history keeps the cancelled date.
 */
export function unfixDate(ctx: Context, weekendId: string): WeekendDetail {
  authorize(ctx, weekendId, 'dates.manage');
  assertOpen(ctx.db, weekendId);
  const weekend = getWeekend(ctx, weekendId);
  if (weekend.settings.datesMode !== 'app') throw conflict('The date is found outside the app');
  if (!weekend.startsOn || !weekend.endsOn) throw conflict('No date is fixed');
  if (!mayUnfixDate(weekend.state, weekend.settings)) {
    throw conflict('The weekend is past the step where the date can be unfixed');
  }
  const { startsOn, endsOn } = weekend;
  transaction(ctx.db, () => {
    run(ctx.db, 'UPDATE weekend SET starts_on = NULL, ends_on = NULL WHERE id = ?', weekendId);
    for (const hook of ctx.datesUnfixed ?? []) hook(ctx, { weekendId, startsOn, endsOn });
    recordHistory(ctx, {
      weekendId,
      action: 'deleted',
      subjectType: 'date',
      subjectId: weekendId,
      subjectLabel: '',
      changes: [{ field: 'dates', old: `${startsOn}/${endsOn}`, new: null }],
    });
    bumpVersion(ctx.db, weekendId);
  });
  return getWeekend(ctx, weekendId);
}

/** Takes the date found outside the app (F2.4); possible until the weekend starts. */
export function enterDates(ctx: Context, weekendId: string, range: DateRange): WeekendDetail {
  authorize(ctx, weekendId, 'dates.manage');
  const weekend = getWeekend(ctx, weekendId);
  if (weekend.settings.datesMode !== 'external') throw conflict('The date is found in the app');
  if (hasStarted(weekend.state)) {
    throw conflict('The weekend has started');
  }
  transaction(ctx.db, () => {
    run(
      ctx.db,
      'UPDATE weekend SET starts_on = ?, ends_on = ? WHERE id = ?',
      range.startsOn,
      range.endsOn,
      weekendId,
    );
    bumpVersion(ctx.db, weekendId);
  });
  return getWeekend(ctx, weekendId);
}

/** Who still owes something at the date step: all answers, or proposals from the organizers (F2.5). */
export function progress(db: Database, weekendId: string): ModuleProgress {
  const proposals = getRow<{ n: number }>(
    db,
    'SELECT COUNT(*) AS n FROM date_option WHERE weekend_id = ?',
    weekendId,
  )!.n;
  const people =
    proposals === 0
      ? allRows<{ person_id: string }>(
          db,
          "SELECT person_id FROM participation WHERE weekend_id = ? AND role = 'organizer'",
          weekendId,
        )
      : allRows<{ person_id: string }>(
          db,
          `SELECT pa.person_id FROM participation pa
           WHERE pa.weekend_id = ?1 AND (
             SELECT COUNT(*) FROM date_answer da
             JOIN date_option o ON o.id = da.option_id
             WHERE da.participation_id = pa.id AND o.weekend_id = ?1) < ?2`,
          weekendId,
          proposals,
        );
  return { missing: { dates: people.map((p) => p.person_id) } };
}
