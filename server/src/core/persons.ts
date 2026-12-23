import { can, uuidv7, type Action, type Person, type PersonListItem } from '@hangover/shared';
import { allRows, getRow, run, transaction, type Database } from '../db/database.ts';
import { createInvite, inviteUrl } from './auth.ts';
import type { Context } from './context.ts';
import { conflict, forbidden, notFound } from './errors.ts';

type PersonRow = { id: string; name: string; is_admin: number };
const toPerson = (row: PersonRow): Person => ({
  id: row.id,
  name: row.name,
  isAdmin: row.is_admin === 1,
});

export const byName = new Intl.Collator('de-CH', { sensitivity: 'base' }).compare;

function requireRight(ctx: Context, action: Action): void {
  if (!can(ctx.actor, action, null, ctx.viaKey ?? false)) throw forbidden();
}

function loadPerson(db: Database, id: string): Person {
  const row = getRow<PersonRow>(db, 'SELECT id, name, is_admin FROM person WHERE id = ?', id);
  if (!row) throw notFound('Person');
  return toPerson(row);
}

/** Names are unique without regard to case, also for umlauts (docs/02-spec.md, Data catalog). */
function requireFreeName(db: Database, name: string, exceptId: string | null): void {
  const taken = allRows<PersonRow>(db, 'SELECT id, name, is_admin FROM person').some(
    (row) => row.id !== exceptId && byName(row.name, name) === 0,
  );
  if (taken) throw conflict('Name already taken');
}

/**
 * Persons by name (F2.12): all for organizers of any weekend and the administrator, otherwise the
 * person herself and those sharing a weekend with her. Devices and invitation only for the administrator.
 */
export function listPersons(ctx: Context): PersonListItem[] {
  requireRight(ctx, 'person.list');
  const organizes = getRow(
    ctx.db,
    "SELECT 1 FROM participation WHERE person_id = ? AND role = 'organizer' LIMIT 1",
    ctx.actor.personId,
  );
  const rows = can(ctx.actor, 'person.listAll', organizes ? 'organizer' : null, ctx.viaKey ?? false)
    ? allRows<PersonRow>(ctx.db, 'SELECT id, name, is_admin FROM person')
    : allRows<PersonRow>(
        ctx.db,
        `SELECT id, name, is_admin FROM person
         WHERE id = ? OR id IN (
           SELECT other.person_id FROM participation own
           JOIN participation other ON other.weekend_id = own.weekend_id
           WHERE own.person_id = ?)`,
        ctx.actor.personId,
        ctx.actor.personId,
      );
  const persons = rows.map(toPerson).sort((a, b) => byName(a.name, b.name));
  if (!can(ctx.actor, 'person.manage', null, ctx.viaKey ?? false)) return persons;
  const devices = new Map(
    allRows<{ person_id: string; n: number }>(
      ctx.db,
      'SELECT person_id, count(*) AS n FROM session WHERE expires_at > ? GROUP BY person_id',
      ctx.now.toISOString(),
    ).map((row) => [row.person_id, row.n]),
  );
  const invited = new Set(
    allRows<{ person_id: string }>(
      ctx.db,
      'SELECT person_id FROM invite WHERE revoked_at IS NULL',
    ).map((row) => row.person_id),
  );
  return persons.map((p) => ({
    ...p,
    devices: devices.get(p.id) ?? 0,
    invited: invited.has(p.id),
  }));
}

/**
 * Adds a person with an invitation link, shown this once (docs/03-arch.md, Data model). An
 * administrator flag from the start hands out access like setting it later, so it needs the right
 * to grant it, which a key never has (F11.3, F11.4).
 */
export function createPerson(
  ctx: Context,
  input: { name: string; isAdmin: boolean },
): { person: Person; inviteUrl: string } {
  requireRight(ctx, 'person.manage');
  if (input.isAdmin) requireRight(ctx, 'person.grant');
  const name = input.name.trim();
  return transaction(ctx.db, () => {
    requireFreeName(ctx.db, name, null);
    const id = uuidv7(ctx.now.getTime());
    run(
      ctx.db,
      'INSERT INTO person (id, name, is_admin, created_at) VALUES (?, ?, ?, ?)',
      id,
      name,
      input.isAdmin ? 1 : 0,
      ctx.now.toISOString(),
    );
    const token = createInvite(ctx.db, id, ctx.now);
    return {
      person: { id, name, isAdmin: input.isAdmin },
      inviteUrl: inviteUrl(ctx.baseUrl, token),
    };
  });
}

/**
 * Renames a person or sets the administrator flag; one administrator always remains. Keys are
 * only made by administrators, so taking the flag deletes the keys of the person (F11.7). The
 * flag hands out access, so only a signed-in device sets it, never a key (F11.3, F11.4); the
 * permission table says so.
 */
export function updatePerson(
  ctx: Context,
  id: string,
  input: { name?: string; isAdmin?: boolean },
): Person {
  requireRight(ctx, 'person.manage');
  if (input.isAdmin !== undefined) requireRight(ctx, 'person.grant');
  return transaction(ctx.db, () => {
    const person = loadPerson(ctx.db, id);
    const name = input.name?.trim() ?? person.name;
    if (input.name !== undefined) requireFreeName(ctx.db, name, id);
    const isAdmin = input.isAdmin ?? person.isAdmin;
    if (person.isAdmin && !isAdmin) {
      const admins = getRow<{ n: number }>(
        ctx.db,
        'SELECT count(*) AS n FROM person WHERE is_admin = 1',
      );
      if ((admins?.n ?? 0) <= 1) throw conflict('The last administrator keeps his flag');
    }
    run(ctx.db, 'UPDATE person SET name = ?, is_admin = ? WHERE id = ?', name, isAdmin ? 1 : 0, id);
    if (person.isAdmin && !isAdmin) run(ctx.db, 'DELETE FROM api_key WHERE person_id = ?', id);
    // The name is part of the state of her weekends; devices load it with the next version.
    run(
      ctx.db,
      `UPDATE weekend SET version = version + 1
       WHERE id IN (SELECT weekend_id FROM participation WHERE person_id = ?)`,
      id,
    );
    return { id, name, isAdmin };
  });
}

/** Replaces the invitation link of a person; the old link and its devices are locked (F1.4). */
export function replaceInvite(ctx: Context, personId: string): string {
  requireRight(ctx, 'person.manage');
  loadPerson(ctx.db, personId);
  return inviteUrl(ctx.baseUrl, createInvite(ctx.db, personId, ctx.now));
}
