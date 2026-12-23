import {
  can,
  DEFAULT_SETTINGS,
  shareText,
  uuidv7,
  weekendState,
  type Action,
  type CreateWeekend,
  type Participant,
  type UpdateWeekend,
  type WeekendDetail,
  type WeekendProposal,
  type WeekendRole,
  type WeekendSettings,
  type WeekendState,
  type WeekendSummary,
} from '@hangover/shared';
import { allRows, getRow, run, transaction, type Database } from '../db/database.ts';
import type { Context, ModuleProgress } from './context.ts';
import { conflict, forbidden, notFound } from './errors.ts';
import { byName } from './persons.ts';

type WeekendRow = {
  id: string;
  title: string;
  starts_on: string | null;
  ends_on: string | null;
  destination: string | null;
  dates_mode: 'app' | 'external';
  responses_mode: 'app' | 'external';
  destination_mode: 'app' | 'external';
  poll_confirms: number;
  created_at: string;
  closed_at: string | null;
  version: number;
};

const settingsOf = (row: WeekendRow): WeekendSettings => ({
  datesMode: row.dates_mode,
  responsesMode: row.responses_mode,
  destinationMode: row.destination_mode,
  pollConfirms: row.poll_confirms === 1,
});

function roleOf(db: Database, weekendId: string, personId: string): WeekendRole | null {
  return (
    getRow<{ role: WeekendRole }>(
      db,
      'SELECT role FROM participation WHERE weekend_id = ? AND person_id = ?',
      weekendId,
      personId,
    )?.role ?? null
  );
}

function loadRow(ctx: Context, id: string): { row: WeekendRow; role: WeekendRole | null } {
  const row = getRow<WeekendRow>(ctx.db, 'SELECT * FROM weekend WHERE id = ?', id);
  const role = row ? roleOf(ctx.db, id, ctx.actor.personId) : null;
  // A weekend the person may not read does not exist for her (F2.12).
  if (!row || !can(ctx.actor, 'weekend.read', role, ctx.viaKey ?? false)) throw notFound('Weekend');
  return { row, role };
}

/**
 * Checks a right on a weekend for store functions of the core and the modules: unknown or hidden
 * weekends answer 404, missing rights 403. Returns the role of the acting person.
 */
export function authorize(ctx: Context, weekendId: string, action: Action): WeekendRole | null {
  const { role } = loadRow(ctx, weekendId);
  if (!can(ctx.actor, action, role, ctx.viaKey ?? false)) throw forbidden();
  return role;
}

/** Raises the version that drives the sync of devices (docs/03-arch.md, Data model). */
export function bumpVersion(db: Database, weekendId: string): void {
  run(db, 'UPDATE weekend SET version = version + 1 WHERE id = ?', weekendId);
}

/** Current version of a weekend. */
export const versionOf = (db: Database, weekendId: string): number =>
  getRow<{ version: number }>(db, 'SELECT version FROM weekend WHERE id = ?', weekendId)!.version;

/**
 * Refuses changes to an archived weekend (F2.6), such as expenses, rates and payments (D6) or
 * entries, sign-ups and documents of the program (F6.12). The state is archive exactly while
 * `closed_at` is set.
 */
export function assertOpen(db: Database, weekendId: string): void {
  const row = getRow<{ closed_at: string | null }>(
    db,
    'SELECT closed_at FROM weekend WHERE id = ?',
    weekendId,
  );
  if (row?.closed_at) throw conflict('The weekend is closed');
}

/** Id of the participation of a person in a weekend; null if she does not take part. */
export function participationOf(db: Database, weekendId: string, personId: string): string | null {
  return (
    getRow<{ id: string }>(
      db,
      'SELECT id FROM participation WHERE weekend_id = ? AND person_id = ?',
      weekendId,
      personId,
    )?.id ?? null
  );
}

const progressOf = (ctx: Context, id: string): ModuleProgress[] =>
  ctx.progress.map((p) => p(ctx.db, id));

/** Every participant has a response, as the responses module reports (F2.5). */
const everyoneResponded = (progress: ModuleProgress[]) => progress.some((p) => p.everyoneResponded);

function stateOf(ctx: Context, row: WeekendRow, progress: ModuleProgress[]): WeekendState {
  return weekendState(
    {
      startsOn: row.starts_on,
      endsOn: row.ends_on,
      destination: row.destination,
      closedAt: row.closed_at,
      shortlistTaken: progress.some((p) => p.shortlistTaken),
      destinationExternal: row.destination_mode === 'external',
      everyoneResponded: everyoneResponded(progress),
    },
    ctx.today,
  );
}

function summaryOf(
  ctx: Context,
  row: WeekendRow,
  role: WeekendRole | null,
  progress: ModuleProgress[],
): WeekendSummary {
  return {
    id: row.id,
    title: row.title,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    destination: row.destination,
    state: stateOf(ctx, row, progress),
    role,
    createdAt: row.created_at,
    closedAt: row.closed_at,
  };
}

/** Weekends of the person, all for the administrator (F2.12), oldest first. */
export function listWeekends(ctx: Context): WeekendSummary[] {
  const rows = allRows<WeekendRow & { role: WeekendRole | null }>(
    ctx.db,
    `SELECT w.*, pa.role FROM weekend w
     ${ctx.actor.isAdmin ? 'LEFT' : ''} JOIN participation pa ON pa.weekend_id = w.id AND pa.person_id = ?
     ORDER BY w.created_at, w.id`,
    ctx.actor.personId,
  );
  return rows.map((row) => summaryOf(ctx, row, row.role, progressOf(ctx, row.id)));
}

const STEP_MODE: Partial<Record<WeekendState, keyof WeekendSettings>> = {
  dates: 'datesMode',
  responses: 'responsesMode',
  destination: 'destinationMode',
};

/**
 * Who still owes something in the current step (F2.5); null if no module knows it. A step outside
 * the app waits for the organizers until they have entered its result; for the responses that is
 * once every participant has one.
 */
function missingOf(
  state: WeekendState,
  settings: WeekendSettings,
  participants: Participant[],
  progress: ModuleProgress[],
): string[] | null {
  const mode = STEP_MODE[state];
  if (mode && settings[mode] === 'external') {
    if (state === 'responses' && everyoneResponded(progress)) return [];
    return participants.filter((p) => p.role === 'organizer').map((p) => p.personId);
  }
  return progress.find((p) => p.missing?.[state])?.missing?.[state] ?? null;
}

export function getWeekend(ctx: Context, id: string): WeekendDetail {
  const { row, role } = loadRow(ctx, id);
  const progress = progressOf(ctx, id);
  const summary = summaryOf(ctx, row, role, progress);
  const settings = settingsOf(row);
  const participants = allRows<{ person_id: string; name: string; role: WeekendRole }>(
    ctx.db,
    `SELECT pa.person_id, p.name, pa.role FROM participation pa JOIN person p ON p.id = pa.person_id
     WHERE pa.weekend_id = ?`,
    id,
  )
    .map((p): Participant => ({ personId: p.person_id, name: p.name, role: p.role }))
    .sort((a, b) => byName(a.name, b.name));
  return {
    ...summary,
    settings,
    participants,
    missing: missingOf(summary.state, settings, participants, progress),
    // In the language of the request, English without one (F12.4); the UI builds its own.
    shareText: shareText(summary, settings, ctx.baseUrl, ctx.lang ?? 'en'),
    version: row.version,
  };
}

/**
 * Proposal for a new weekend: participants, organizers and settings of the last one (F2.11).
 * Before the first weekend everybody participates and the administrator organizes.
 */
export function proposeWeekend(ctx: Context): WeekendProposal {
  if (!can(ctx.actor, 'weekend.create', null, ctx.viaKey ?? false)) throw forbidden();
  const last = getRow<WeekendRow>(
    ctx.db,
    'SELECT * FROM weekend ORDER BY created_at DESC, id DESC LIMIT 1',
  );
  if (!last) {
    const persons = allRows<{ id: string }>(
      ctx.db,
      'SELECT id FROM person ORDER BY created_at, id',
    );
    return {
      participants: persons.map((p) => ({
        personId: p.id,
        role: p.id === ctx.actor.personId ? 'organizer' : 'participant',
      })),
      settings: { ...DEFAULT_SETTINGS },
    };
  }
  const participants = allRows<{ person_id: string; role: WeekendRole }>(
    ctx.db,
    'SELECT person_id, role FROM participation WHERE weekend_id = ? ORDER BY rowid',
    last.id,
  ).map((p) => ({ personId: p.person_id, role: p.role }));
  return { participants, settings: settingsOf(last) };
}

function requirePerson(db: Database, personId: string): void {
  if (!getRow(db, 'SELECT 1 FROM person WHERE id = ?', personId)) throw notFound('Person');
}

/** Creates a weekend; what is not given comes from the last weekend (F2.11). */
export function createWeekend(ctx: Context, input: CreateWeekend): WeekendDetail {
  if (!can(ctx.actor, 'weekend.create', null, ctx.viaKey ?? false)) throw forbidden();
  const proposal = input.participants && input.settings ? null : proposeWeekend(ctx);
  const participants = input.participants ?? proposal!.participants;
  const settings = input.settings ?? proposal!.settings;
  const id = uuidv7(ctx.now.getTime());
  transaction(ctx.db, () => {
    run(
      ctx.db,
      `INSERT INTO weekend (id, title, starts_on, ends_on, destination, dates_mode, responses_mode,
         destination_mode, poll_confirms, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      input.title.trim(),
      input.startsOn ?? null,
      input.endsOn ?? null,
      input.destination ?? null,
      settings.datesMode,
      settings.responsesMode,
      settings.destinationMode,
      settings.pollConfirms ? 1 : 0,
      ctx.now.toISOString(),
    );
    const roles = new Map(participants.map((p) => [p.personId, p.role]));
    if (roles.size === 0) throw conflict('A weekend needs at least one participant');
    for (const [personId, role] of roles) {
      requirePerson(ctx.db, personId);
      run(
        ctx.db,
        'INSERT INTO participation (id, weekend_id, person_id, role) VALUES (?, ?, ?, ?)',
        uuidv7(ctx.now.getTime()),
        id,
        personId,
        role,
      );
    }
  });
  return getWeekend(ctx, id);
}

/** Title and the flow of each step, in the app or outside (F2.4 takes the results later). */
export function updateWeekend(ctx: Context, id: string, input: UpdateWeekend): WeekendDetail {
  authorize(ctx, id, 'weekend.update');
  const { row } = loadRow(ctx, id);
  const settings = { ...settingsOf(row), ...input.settings };
  transaction(ctx.db, () => {
    run(
      ctx.db,
      `UPDATE weekend SET title = ?, dates_mode = ?, responses_mode = ?, destination_mode = ?,
         poll_confirms = ?, version = version + 1
       WHERE id = ?`,
      input.title?.trim() ?? row.title,
      settings.datesMode,
      settings.responsesMode,
      settings.destinationMode,
      settings.pollConfirms ? 1 : 0,
      id,
    );
  });
  return getWeekend(ctx, id);
}

/** Organizers add participants; who organizes, only the administrator decides. */
function authorizeMember(
  ctx: Context,
  weekendId: string,
  personId: string,
  role: WeekendRole | null,
) {
  authorize(ctx, weekendId, 'weekend.participants');
  const current = roleOf(ctx.db, weekendId, personId);
  if (
    (role === 'organizer' || current === 'organizer') &&
    !can(ctx.actor, 'weekend.organizers', null, ctx.viaKey ?? false)
  ) {
    throw forbidden();
  }
  return current;
}

export function setParticipant(
  ctx: Context,
  weekendId: string,
  personId: string,
  role: WeekendRole,
): WeekendDetail {
  const current = authorizeMember(ctx, weekendId, personId, role);
  requirePerson(ctx.db, personId);
  if (current !== role) {
    transaction(ctx.db, () => {
      if (current) {
        run(
          ctx.db,
          'UPDATE participation SET role = ? WHERE weekend_id = ? AND person_id = ?',
          role,
          weekendId,
          personId,
        );
      } else {
        run(
          ctx.db,
          'INSERT INTO participation (id, weekend_id, person_id, role) VALUES (?, ?, ?, ?)',
          uuidv7(ctx.now.getTime()),
          weekendId,
          personId,
          role,
        );
      }
      bumpVersion(ctx.db, weekendId);
    });
  }
  return getWeekend(ctx, weekendId);
}

/** Tells the modules that a participation or a confirmation changed, in the caller's transaction. */
export function participantsChanged(ctx: Context, weekendId: string): void {
  for (const hook of ctx.participantsChanged ?? []) hook(ctx, weekendId);
}

export function removeParticipant(
  ctx: Context,
  weekendId: string,
  personId: string,
): WeekendDetail {
  const current = authorizeMember(ctx, weekendId, personId, null);
  if (current) {
    try {
      transaction(ctx.db, () => {
        const count = getRow<{ n: number }>(
          ctx.db,
          'SELECT COUNT(*) AS n FROM participation WHERE weekend_id = ?',
          weekendId,
        )!.n;
        if (count <= 1) throw conflict('A weekend keeps at least one participant');
        run(
          ctx.db,
          'DELETE FROM participation WHERE weekend_id = ? AND person_id = ?',
          weekendId,
          personId,
        );
        participantsChanged(ctx, weekendId);
        bumpVersion(ctx.db, weekendId);
      });
    } catch (error) {
      // Modules refer to the participation, for instance with expenses (D5).
      if (String(error).includes('FOREIGN KEY'))
        throw conflict('The person has data in this weekend');
      throw error;
    }
  }
  return getWeekend(ctx, weekendId);
}

/**
 * Moves a weekend in settlement to the archive (F2.6); the lock of expenses follows with D6. A module
 * may refuse it in the same transaction, such as the expenses module while a rate is missing (F7.21).
 */
export function closeWeekend(ctx: Context, id: string): WeekendDetail {
  transaction(ctx.db, () => {
    authorize(ctx, id, 'weekend.close');
    if (getWeekend(ctx, id).state !== 'settlement')
      throw conflict('Only a weekend in settlement can be closed');
    for (const check of ctx.beforeClose ?? []) check(ctx, id);
    run(
      ctx.db,
      'UPDATE weekend SET closed_at = ?, version = version + 1 WHERE id = ?',
      ctx.now.toISOString(),
      id,
    );
  });
  return getWeekend(ctx, id);
}
