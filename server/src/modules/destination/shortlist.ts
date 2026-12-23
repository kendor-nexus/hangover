import {
  can,
  DESTINATION_REFUSALS,
  uuidv7,
  type DestinationFinding,
  type DestinationInput,
} from '@hangover/shared';
import { conflict, forbidden, notFound } from '../../core/errors.ts';
import { authorize, bumpVersion } from '../../core/weekends.ts';
import { getRow, run, transaction, type Database } from '../../db/database.ts';
import { foundOutside, startPreliminary } from './rounds.ts';
import { findingOf, profileOf, type DestinationRow, type DestinationContext } from './view.ts';

const hasRounds = (db: Database, weekendId: string) =>
  Boolean(getRow(db, 'SELECT 1 FROM vote_round WHERE weekend_id = ? LIMIT 1', weekendId));

function insertDestination(
  ctx: DestinationContext,
  weekendId: string,
  position: number,
  input: DestinationInput,
): string {
  const id = uuidv7(ctx.now.getTime());
  run(
    ctx.db,
    `INSERT INTO destination (id, weekend_id, status, position, city, country, character, summary,
       profile, images_pending, created_at, updated_at)
     VALUES (?, ?, 'preview', ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    id,
    weekendId,
    position,
    input.city,
    input.country,
    input.character,
    input.summary,
    JSON.stringify(profileOf(input)),
    ctx.now.toISOString(),
    ctx.now.toISOString(),
  );
  return id;
}

/**
 * Puts a pasted shortlist into the preview, replacing an earlier preview (F4.10, F11.5). Once a
 * round has started, only single destinations change (F4.1). Returns the new destinations, whose
 * pictures `searchImages` looks for afterwards.
 */
export function setPreview(
  ctx: DestinationContext,
  weekendId: string,
  destinations: readonly DestinationInput[],
): string[] {
  authorize(ctx, weekendId, 'destination.manage');
  return transaction(ctx.db, () => {
    if (foundOutside(ctx.db, weekendId)) throw conflict(DESTINATION_REFUSALS.external);
    if (hasRounds(ctx.db, weekendId)) {
      throw conflict(DESTINATION_REFUSALS.roundStarted);
    }
    run(ctx.db, "DELETE FROM destination WHERE weekend_id = ? AND status = 'preview'", weekendId);
    const ids = destinations.map((d, i) => insertDestination(ctx, weekendId, i + 1, d));
    bumpVersion(ctx.db, weekendId);
    return ids;
  });
}

export function discardPreview(ctx: DestinationContext, weekendId: string): DestinationFinding {
  authorize(ctx, weekendId, 'destination.manage');
  transaction(ctx.db, () => {
    run(ctx.db, "DELETE FROM destination WHERE weekend_id = ? AND status = 'preview'", weekendId);
    bumpVersion(ctx.db, weekendId);
  });
  return findingOf(ctx, weekendId);
}

/**
 * Takes the preview as shortlist (F4.1): it replaces the earlier one as long as no round has
 * started; with `start` the preliminary round begins in the same transaction.
 */
export function takeShortlist(
  ctx: DestinationContext,
  weekendId: string,
  start: boolean,
): DestinationFinding {
  const role = authorize(ctx, weekendId, 'destination.manage');
  if (start && !can(ctx.actor, 'round.manage', role, ctx.viaKey ?? false)) throw forbidden();
  transaction(ctx.db, () => {
    const preview = getRow(
      ctx.db,
      "SELECT 1 FROM destination WHERE weekend_id = ? AND status = 'preview' LIMIT 1",
      weekendId,
    );
    if (!preview) throw conflict(DESTINATION_REFUSALS.noPreview);
    if (hasRounds(ctx.db, weekendId)) {
      throw conflict(DESTINATION_REFUSALS.roundStarted);
    }
    if (
      getRow(
        ctx.db,
        'SELECT 1 FROM destination_decision WHERE weekend_id = ? AND destination_id IS NOT NULL',
        weekendId,
      )
    ) {
      throw conflict(DESTINATION_REFUSALS.decided);
    }
    run(ctx.db, "DELETE FROM destination WHERE weekend_id = ? AND status = 'taken'", weekendId);
    run(
      ctx.db,
      "UPDATE destination SET status = 'taken' WHERE weekend_id = ? AND status = 'preview'",
      weekendId,
    );
    if (start) startPreliminary(ctx, weekendId);
    bumpVersion(ctx.db, weekendId);
  });
  return findingOf(ctx, weekendId);
}

/** A destination of the weekend, in the preview or taken; 404 for any other. */
export function destinationRow(
  ctx: DestinationContext,
  weekendId: string,
  id: string,
): DestinationRow {
  const row = getRow<DestinationRow>(
    ctx.db,
    'SELECT * FROM destination WHERE id = ? AND weekend_id = ?',
    id,
    weekendId,
  );
  if (!row) throw notFound('Destination');
  return row;
}

/**
 * Changes every attribute of a destination, in the preview or afterwards (F4.10, F4.1). A new city
 * or country searches the pictures again; an own picture stays. Returns whether to search.
 */
export function updateDestination(
  ctx: DestinationContext,
  weekendId: string,
  id: string,
  input: DestinationInput,
): boolean {
  authorize(ctx, weekendId, 'destination.manage');
  return transaction(ctx.db, () => {
    const row = destinationRow(ctx, weekendId, id);
    const moved = row.city !== input.city || row.country !== input.country;
    run(
      ctx.db,
      `UPDATE destination SET city = ?, country = ?, character = ?, summary = ?, profile = ?,
         images_pending = ?, updated_at = ?
       WHERE id = ?`,
      input.city,
      input.country,
      input.character,
      input.summary,
      JSON.stringify(profileOf(input)),
      moved ? 1 : row.images_pending,
      ctx.now.toISOString(),
      id,
    );
    if (moved) {
      run(
        ctx.db,
        "DELETE FROM destination_image WHERE destination_id = ? AND source = 'wikimedia'",
        id,
      );
    }
    bumpVersion(ctx.db, weekendId);
    return moved;
  });
}

/** Removes a destination that is part of no round yet (F4.10). */
export function deleteDestination(
  ctx: DestinationContext,
  weekendId: string,
  id: string,
): DestinationFinding {
  authorize(ctx, weekendId, 'destination.manage');
  transaction(ctx.db, () => {
    destinationRow(ctx, weekendId, id);
    if (getRow(ctx.db, 'SELECT 1 FROM round_entry WHERE destination_id = ? LIMIT 1', id)) {
      throw conflict('The destination is part of a round');
    }
    if (getRow(ctx.db, 'SELECT 1 FROM destination_decision WHERE destination_id = ?', id)) {
      throw conflict('The destination is the one of the weekend');
    }
    run(ctx.db, 'DELETE FROM destination WHERE id = ?', id);
    bumpVersion(ctx.db, weekendId);
  });
  return findingOf(ctx, weekendId);
}
