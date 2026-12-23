import type { Mutation, MutationResult, WeekendModules, WeekendSnapshot } from '@hangover/shared';
import { getRow, run, transaction, type Database } from '../db/database.ts';
import type { Context, MutationContext, MutationHandlers, StateProvider } from './context.ts';
import { conflict, invalid } from './errors.ts';
import { authorize, getWeekend, versionOf } from './weekends.ts';

/** A part of the state with the name of its module (docs/03-arch.md, Sync). */
export type StatePart = readonly [name: keyof WeekendModules, read: StateProvider];

/** Stamp of the lists for all weekends that are part of every state (docs/03-arch.md, Sync). */
export type ListStamp = (db: Database) => string;

/**
 * Whole state of a weekend for the device: version, stamp of the lists, weekend and the part of
 * each module. With `since` equal to the current version and the same stamp (or none, from an
 * older build) only version and stamp, the device has the rest already.
 */
export function readSnapshot(
  ctx: Context,
  weekendId: string,
  since: number | undefined,
  parts: readonly StatePart[],
  known?: { lists: string | undefined; stamp: ListStamp },
): WeekendSnapshot {
  const weekend = getWeekend(ctx, weekendId);
  const lists = known?.stamp(ctx.db);
  const sameLists = known?.lists === undefined || known.lists === lists;
  const stamp = lists === undefined ? {} : { lists };
  if (since === weekend.version && sameLists) return { version: weekend.version, ...stamp };
  const modules = Object.fromEntries(parts.map(([name, read]) => [name, read(ctx, weekendId)]));
  return { version: weekend.version, ...stamp, weekend, modules: modules as WeekendModules };
}

/**
 * Carries out an order from the queue of a device exactly once (F10.3): the change of the module
 * and the note of its id share one transaction. A known id is only confirmed; if the change fails,
 * nothing is noted and the device may send the order again.
 */
export function applyMutation(
  ctx: Context,
  weekendId: string,
  mutation: Mutation,
  handlers: MutationHandlers,
): MutationResult {
  return transaction(ctx.db, () => {
    authorize(ctx, weekendId, 'weekend.read');
    const known = getRow<{ person_id: string; weekend_id: string }>(
      ctx.db,
      'SELECT person_id, weekend_id FROM mutation WHERE id = ?',
      mutation.id,
    );
    if (known) {
      // The same id from another person or for another weekend is no repeat of this order.
      if (known.person_id !== ctx.actor.personId || known.weekend_id !== weekendId) {
        throw conflict('The id of the order is taken');
      }
      return { id: mutation.id, version: versionOf(ctx.db, weekendId), duplicate: true };
    }
    const apply = handlers[mutation.type] as
      ((ctx: MutationContext, weekendId: string, payload: unknown) => void) | undefined;
    if (!apply) throw invalid(`Unknown kind of order ${mutation.type}`);
    apply(
      { ...ctx, baseVersion: mutation.baseVersion, version: versionOf(ctx.db, weekendId) },
      weekendId,
      mutation.payload,
    );
    run(
      ctx.db,
      'INSERT INTO mutation (id, person_id, weekend_id, type, applied_at) VALUES (?, ?, ?, ?, ?)',
      mutation.id,
      ctx.actor.personId,
      weekendId,
      mutation.type,
      ctx.now.toISOString(),
    );
    return { id: mutation.id, version: versionOf(ctx.db, weekendId), duplicate: false };
  });
}
