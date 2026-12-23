import {
  can,
  countResponses,
  responseFromPoll,
  type ResponseAnswer,
  type ResponsesOverview,
  type SetResponse,
} from '@hangover/shared';
import type { Context, DatesFixed, DatesUnfixed, ModuleProgress } from '../../core/context.ts';
import { conflict, forbidden, notFound } from '../../core/errors.ts';
import { byName } from '../../core/persons.ts';
import {
  assertOpen,
  authorize,
  bumpVersion,
  getWeekend,
  participantsChanged,
} from '../../core/weekends.ts';
import { allRows, getRow, run, transaction, type Database } from '../../db/database.ts';

type Row = {
  person_id: string;
  name: string;
  answer: ResponseAnswer | null;
  note: string | null;
};

const SELECT = `SELECT pa.person_id, p.name, r.answer, r.note FROM participation pa
  JOIN person p ON p.id = pa.person_id
  LEFT JOIN response r ON r.participation_id = pa.id
  WHERE pa.weekend_id = ?`;

/** Answers of all participants and the number per answer (F5.2). */
export function getResponses(ctx: Context, weekendId: string): ResponsesOverview {
  authorize(ctx, weekendId, 'weekend.read');
  const responses = allRows<Row>(ctx.db, SELECT, weekendId)
    .map((r) => ({ personId: r.person_id, name: r.name, answer: r.answer, note: r.note }))
    .sort((a, b) => byName(a.name, b.name));
  return { responses, counts: countResponses(responses) };
}

/**
 * Sets answer and note of a person (F5.1): everybody for themselves, organizers for others.
 * Fields left out stay; an answer and a note both empty remove the row. Where the step runs
 * outside the app, organizers enter all of them (F2.4).
 */
export function setResponse(
  ctx: Context,
  weekendId: string,
  personId: string,
  input: SetResponse,
): ResponsesOverview {
  const role = authorize(
    ctx,
    weekendId,
    personId === ctx.actor.personId ? 'response.answer' : 'response.proxy',
  );
  const weekend = getWeekend(ctx, weekendId);
  if (
    weekend.settings.responsesMode === 'external' &&
    !can(ctx.actor, 'response.proxy', role, ctx.viaKey ?? false)
  ) {
    throw forbidden();
  }
  if (!weekend.startsOn) throw conflict('The date of the weekend is not fixed yet');
  assertOpen(ctx.db, weekendId);
  const participation = getRow<{ id: string; answer: ResponseAnswer | null; note: string | null }>(
    ctx.db,
    `SELECT pa.id, r.answer, r.note FROM participation pa
     LEFT JOIN response r ON r.participation_id = pa.id
     WHERE pa.weekend_id = ? AND pa.person_id = ?`,
    weekendId,
    personId,
  );
  if (!participation) throw notFound('Participant');
  const answer = input.answer === undefined ? participation.answer : input.answer;
  const note = input.note === undefined ? participation.note : input.note;
  transaction(ctx.db, () => {
    // Answer changed by hand: cancelling the date leaves it as it is (F3.5). A note alone does not.
    if (answer !== participation.answer) {
      run(ctx.db, 'DELETE FROM response_before_fix WHERE participation_id = ?', participation.id);
    }
    if (answer === null && note === null) {
      run(ctx.db, 'DELETE FROM response WHERE participation_id = ?', participation.id);
    } else {
      run(
        ctx.db,
        `INSERT INTO response (participation_id, answer, note, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (participation_id) DO UPDATE SET answer = excluded.answer,
           note = excluded.note, updated_at = excluded.updated_at`,
        participation.id,
        answer,
        note,
        ctx.now.toISOString(),
      );
    }
    // A confirmation decides who votes on the destination (D1).
    participantsChanged(ctx, weekendId);
    bumpVersion(ctx.db, weekendId);
  });
  return getResponses(ctx, weekendId);
}

/**
 * Takes over the answers of the date poll for the fixed proposal if the weekend is set so (F5.3):
 * yes becomes yes, if needed becomes maybe, no stays no, without answer stays open. Notes stay.
 * The answer before is kept in response_before_fix, so cancelling the date can restore it (F3.5).
 * Responses kept from a cancelled date count only for that date: fixing another one clears their
 * answers first, fixing the same one again leaves them and takes over only where none is. An answer
 * before fixing can only come from a cancelled date (a response needs a date); without a noted
 * date, from a cancelling before v0.6.2, it counts as given for another one.
 */
export function takeOverPoll(ctx: Context, event: DatesFixed): void {
  const { weekendId } = event;
  run(
    ctx.db,
    `DELETE FROM response_before_fix
     WHERE participation_id IN (SELECT id FROM participation WHERE weekend_id = ?)`,
    weekendId,
  );
  const cancelled = getRow<{ starts_on: string; ends_on: string }>(
    ctx.db,
    'SELECT starts_on, ends_on FROM response_cancelled_date WHERE weekend_id = ?',
    weekendId,
  );
  run(ctx.db, 'DELETE FROM response_cancelled_date WHERE weekend_id = ?', weekendId);
  const sameDate = cancelled?.starts_on === event.startsOn && cancelled.ends_on === event.endsOn;
  if (!sameDate) {
    // Answers without a note disappear with their row, the others keep the note (F5.3).
    run(
      ctx.db,
      `DELETE FROM response WHERE note IS NULL
       AND participation_id IN (SELECT id FROM participation WHERE weekend_id = ?)`,
      weekendId,
    );
    run(
      ctx.db,
      `UPDATE response SET answer = NULL, updated_at = ?
       WHERE answer IS NOT NULL
         AND participation_id IN (SELECT id FROM participation WHERE weekend_id = ?)`,
      ctx.now.toISOString(),
      weekendId,
    );
  }
  if (getWeekend(ctx, weekendId).settings.pollConfirms) {
    for (const { personId, answer } of event.answers) {
      if (sameDate && answerOf(ctx.db, weekendId, personId)) continue;
      takeOver(ctx, weekendId, personId, answer);
    }
  }
  participantsChanged(ctx, weekendId);
}

function answerOf(db: Database, weekendId: string, personId: string): ResponseAnswer | null {
  return (
    getRow<{ answer: ResponseAnswer | null }>(
      db,
      `SELECT r.answer FROM response r JOIN participation pa ON pa.id = r.participation_id
       WHERE pa.weekend_id = ? AND pa.person_id = ?`,
      weekendId,
      personId,
    )?.answer ?? null
  );
}

/** Takes over the poll answer of one person and keeps the answer before (F3.5, F5.3). */
function takeOver(
  ctx: Context,
  weekendId: string,
  personId: string,
  answer: DatesFixed['answers'][number]['answer'],
): void {
  run(
    ctx.db,
    `INSERT INTO response_before_fix (participation_id, answer, existed)
     SELECT pa.id, r.answer, r.participation_id IS NOT NULL FROM participation pa
     LEFT JOIN response r ON r.participation_id = pa.id
     WHERE pa.weekend_id = ? AND pa.person_id = ?`,
    weekendId,
    personId,
  );
  run(
    ctx.db,
    `INSERT INTO response (participation_id, answer, note, updated_at)
     SELECT id, ?, NULL, ? FROM participation WHERE weekend_id = ? AND person_id = ?
     ON CONFLICT (participation_id) DO UPDATE SET answer = excluded.answer,
       updated_at = excluded.updated_at`,
    responseFromPoll(answer),
    ctx.now.toISOString(),
    weekendId,
    personId,
  );
}

/**
 * Restores the responses taken over by fixing the date, as they were before (F3.5): without a row
 * before, the answer becomes empty, otherwise it returns; the note stays. Answered by hand since,
 * the response has no row in response_before_fix any more and stays, for the cancelled date only.
 */
export function restorePoll(ctx: Context, event: DatesUnfixed): void {
  const { weekendId } = event;
  const rows = allRows<{
    participation_id: string;
    answer: ResponseAnswer | null;
    existed: number;
  }>(
    ctx.db,
    `SELECT b.participation_id, b.answer, b.existed FROM response_before_fix b
     JOIN participation pa ON pa.id = b.participation_id
     WHERE pa.weekend_id = ?`,
    weekendId,
  );
  for (const row of rows) {
    const answer = row.existed ? row.answer : null;
    // Without an answer before, a response without a note disappears.
    if (answer === null) {
      run(
        ctx.db,
        'DELETE FROM response WHERE participation_id = ? AND note IS NULL',
        row.participation_id,
      );
    }
    run(
      ctx.db,
      'UPDATE response SET answer = ?, updated_at = ? WHERE participation_id = ?',
      answer,
      ctx.now.toISOString(),
      row.participation_id,
    );
    run(ctx.db, 'DELETE FROM response_before_fix WHERE participation_id = ?', row.participation_id);
  }
  run(
    ctx.db,
    `INSERT INTO response_cancelled_date (weekend_id, starts_on, ends_on) VALUES (?, ?, ?)
     ON CONFLICT (weekend_id) DO UPDATE SET starts_on = excluded.starts_on,
       ends_on = excluded.ends_on`,
    weekendId,
    event.startsOn,
    event.endsOn,
  );
  participantsChanged(ctx, weekendId);
}

/** Who has not answered yet (F2.5). */
export function progress(db: Database, weekendId: string): ModuleProgress {
  const rows = allRows<Row>(db, SELECT, weekendId);
  const missing = rows.filter((r) => r.answer === null).map((r) => r.person_id);
  return {
    missing: { responses: missing },
    // Ends the responses step outside the app and starts the destination step outside (F2.5).
    everyoneResponded: rows.length > 0 && missing.length === 0,
    // Who may vote on the destination (D1): the destination module reads it at the start of a round.
    confirmed: rows.filter((r) => r.answer === 'yes').map((r) => r.person_id),
  };
}
