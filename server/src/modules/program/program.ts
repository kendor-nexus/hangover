import {
  can,
  MAX_DOCUMENT_BYTES,
  missingDocuments,
  PERSONAL_DOCUMENT_REFUSED,
  programItemInputSchema,
  sniffDocumentType,
  uuidv7,
  type DocumentType,
  type ProgramDocument,
  type ProgramItem,
  type ProgramItemInput,
  type ProgramOverview,
} from '@hangover/shared';
import type { Context } from '../../core/context.ts';
import { conflict, forbidden, notFound, validation } from '../../core/errors.ts';
import { assertOpen, authorize, bumpVersion, participationOf } from '../../core/weekends.ts';
import { allRows, getRow, run, transaction } from '../../db/database.ts';

type ItemRow = {
  id: string;
  kind: ProgramItem['kind'];
  title: string;
  starts_at: string;
  ends_at: string | null;
  tz: string;
  place: string | null;
  flight_no: string | null;
  booking_no: string | null;
  cost: string | null;
  note: string | null;
};

type DocumentRow = {
  id: string;
  item_id: string;
  person_id: string | null;
  title: string;
  file_sha256: string;
  type: DocumentType;
  size: number;
  updated_at: string;
};

/**
 * Program, documents and sign-ups of a weekend, as far as the acting person may read them: a
 * personal document only for its person and the organizers (F6.7). Organizers also get who still
 * lacks one (F6.11).
 */
export function getProgram(ctx: Context, weekendId: string): ProgramOverview {
  const role = authorize(ctx, weekendId, 'weekend.read');
  const sees = can(ctx.actor, 'document.others', role, ctx.viaKey ?? false);
  const items = allRows<ItemRow>(
    ctx.db,
    'SELECT * FROM program_item WHERE weekend_id = ? ORDER BY starts_at, title, id',
    weekendId,
  ).map((row): ProgramItem => {
    const attendees = allRows<{ person_id: string }>(
      ctx.db,
      `SELECT pa.person_id FROM program_attendance a
       JOIN participation pa ON pa.id = a.participation_id
       WHERE a.item_id = ? AND a.attending = 1 ORDER BY pa.person_id`,
      row.id,
    ).map((r) => r.person_id);
    return {
      id: row.id,
      kind: row.kind,
      title: row.title,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      timeZone: row.tz,
      place: row.place,
      flightNo: row.flight_no,
      bookingNo: row.booking_no,
      cost: row.cost,
      note: row.note,
      attendees: row.kind === 'excursion' ? attendees : [],
    };
  });
  const documents = allRows<DocumentRow>(
    ctx.db,
    `SELECT d.id, d.item_id, pa.person_id, d.title, d.file_sha256, f.type, f.size, d.updated_at
     FROM program_document d
     JOIN program_item i ON i.id = d.item_id
     JOIN file f ON f.sha256 = d.file_sha256
     LEFT JOIN participation pa ON pa.id = d.participation_id
     WHERE i.weekend_id = ? ORDER BY d.created_at, d.id`,
    weekendId,
  )
    .filter((d) => sees || d.person_id === null || d.person_id === ctx.actor.personId)
    .map((d): ProgramDocument => ({
      id: d.id,
      itemId: d.item_id,
      personId: d.person_id,
      title: d.title,
      type: d.type,
      sha256: d.file_sha256,
      size: d.size,
      updatedAt: d.updated_at,
    }));
  // Whoever may read all documents knows who lacks one; the others never see the lists.
  const missing = sees ? missingDocuments(items, documents, confirmedOf(ctx, weekendId)) : [];
  return { items, documents, missing };
}

/** Persons who confirmed the weekend, reported by the responses module (F6.11). */
function confirmedOf(ctx: Context, weekendId: string): string[] {
  return [...new Set(ctx.progress.flatMap((p) => p(ctx.db, weekendId).confirmed ?? []))];
}

const now = (ctx: Context) => ctx.now.toISOString();

function itemRow(ctx: Context, weekendId: string, itemId: string): ItemRow {
  const row = getRow<ItemRow>(
    ctx.db,
    'SELECT * FROM program_item WHERE id = ? AND weekend_id = ?',
    itemId,
    weekendId,
  );
  if (!row) throw notFound('Program item');
  return row;
}

function values(input: ProgramItemInput) {
  const item = programItemInputSchema.parse(input);
  return [
    item.kind,
    item.title,
    new Date(item.startsAt).toISOString(),
    item.endsAt && new Date(item.endsAt).toISOString(),
    item.timeZone,
    item.place,
    item.flightNo,
    item.bookingNo,
    item.cost,
    item.note,
  ] as const;
}

/** Adds an item to the program (F6.1). */
export function addItem(ctx: Context, weekendId: string, input: ProgramItemInput): ProgramOverview {
  authorize(ctx, weekendId, 'program.manage');
  assertOpen(ctx.db, weekendId);
  const fields = values(input);
  transaction(ctx.db, () => {
    run(
      ctx.db,
      `INSERT INTO program_item (id, weekend_id, kind, title, starts_at, ends_at, tz, place,
         flight_no, booking_no, cost, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      uuidv7(ctx.now.getTime()),
      weekendId,
      ...fields,
      now(ctx),
      now(ctx),
    );
    bumpVersion(ctx.db, weekendId);
  });
  return getProgram(ctx, weekendId);
}

/**
 * Changes an item. Sign-ups of an item that stops being an excursion are dropped, because only
 * excursions take them (F6.4).
 */
export function updateItem(
  ctx: Context,
  weekendId: string,
  itemId: string,
  input: ProgramItemInput,
): ProgramOverview {
  authorize(ctx, weekendId, 'program.manage');
  assertOpen(ctx.db, weekendId);
  const fields = values(input);
  transaction(ctx.db, () => {
    itemRow(ctx, weekendId, itemId);
    run(
      ctx.db,
      `UPDATE program_item SET kind = ?, title = ?, starts_at = ?, ends_at = ?, tz = ?, place = ?,
         flight_no = ?, booking_no = ?, cost = ?, note = ?, updated_at = ? WHERE id = ?`,
      ...fields,
      now(ctx),
      itemId,
    );
    if (fields[0] !== 'excursion') {
      run(ctx.db, 'DELETE FROM program_attendance WHERE item_id = ?', itemId);
    }
    bumpVersion(ctx.db, weekendId);
  });
  return getProgram(ctx, weekendId);
}

/** Deletes an item with its sign-ups and documents; the files stay for the cleanup. */
export function deleteItem(ctx: Context, weekendId: string, itemId: string): ProgramOverview {
  authorize(ctx, weekendId, 'program.manage');
  assertOpen(ctx.db, weekendId);
  transaction(ctx.db, () => {
    itemRow(ctx, weekendId, itemId);
    run(ctx.db, 'DELETE FROM program_item WHERE id = ?', itemId);
    bumpVersion(ctx.db, weekendId);
  });
  return getProgram(ctx, weekendId);
}

/** Own sign-up for or off an excursion (F6.4). */
export function setAttendance(
  ctx: Context,
  weekendId: string,
  itemId: string,
  attending: boolean,
): ProgramOverview {
  authorize(ctx, weekendId, 'program.attend');
  const participation = participationOf(ctx.db, weekendId, ctx.actor.personId);
  if (!participation) throw forbidden();
  assertOpen(ctx.db, weekendId);
  transaction(ctx.db, () => {
    if (itemRow(ctx, weekendId, itemId).kind !== 'excursion') {
      throw conflict('Only excursions take sign-ups');
    }
    run(
      ctx.db,
      `INSERT INTO program_attendance (item_id, participation_id, attending, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (item_id, participation_id)
       DO UPDATE SET attending = excluded.attending, updated_at = excluded.updated_at`,
      itemId,
      participation,
      attending ? 1 : 0,
      now(ctx),
    );
    bumpVersion(ctx.db, weekendId);
  });
  return getProgram(ctx, weekendId);
}

/**
 * Takes a file as document of an item: for all, or personal for one person, whose earlier one it
 * replaces (F6.3, F6.6); for an excursion only for a signed-up person (F6.6). The kind comes from the bytes, not from what the client claims.
 */
export function putDocument(
  ctx: Context,
  weekendId: string,
  itemId: string,
  input: { title: string; personId?: string },
  bytes: Uint8Array,
): ProgramOverview {
  const personal = input.personId !== undefined;
  authorize(
    ctx,
    weekendId,
    !personal
      ? 'document.shared'
      : input.personId === ctx.actor.personId
        ? 'document.own'
        : 'document.others',
  );
  assertOpen(ctx.db, weekendId);
  const participation = personal ? participationOf(ctx.db, weekendId, input.personId!) : null;
  if (personal && !participation) throw notFound('Participant');
  const item = itemRow(ctx, weekendId, itemId);
  if (participation && item.kind === 'excursion' && !isAttending(ctx, itemId, participation)) {
    throw conflict(PERSONAL_DOCUMENT_REFUSED);
  }
  if (bytes.length === 0) throw validation('empty', 'The file is empty', 'file');
  if (bytes.length > MAX_DOCUMENT_BYTES) throw validation('too_large', 'File too large', 'file');
  const type = sniffDocumentType(bytes);
  if (!type) throw validation('not_a_document', 'Only PDF, JPEG, PNG or WebP files', 'file');
  const sha256 = ctx.files.put(ctx.db, bytes, type, ctx.now);
  transaction(ctx.db, () => {
    itemRow(ctx, weekendId, itemId);
    const existing = participation
      ? getRow<{ id: string }>(
          ctx.db,
          'SELECT id FROM program_document WHERE item_id = ? AND participation_id = ?',
          itemId,
          participation,
        )
      : undefined;
    if (existing) {
      run(
        ctx.db,
        'UPDATE program_document SET title = ?, file_sha256 = ?, updated_at = ? WHERE id = ?',
        input.title,
        sha256,
        now(ctx),
        existing.id,
      );
    } else {
      run(
        ctx.db,
        `INSERT INTO program_document (id, item_id, participation_id, title, file_sha256,
           created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        uuidv7(ctx.now.getTime()),
        itemId,
        participation,
        input.title,
        sha256,
        ctx.actor.personId,
        now(ctx),
        now(ctx),
      );
    }
    bumpVersion(ctx.db, weekendId);
  });
  return getProgram(ctx, weekendId);
}

/** Whether the participation is signed up for the item (F6.4). */
function isAttending(ctx: Context, itemId: string, participation: string): boolean {
  return (
    getRow(
      ctx.db,
      'SELECT 1 FROM program_attendance WHERE item_id = ? AND participation_id = ? AND attending = 1',
      itemId,
      participation,
    ) !== undefined
  );
}

type DocumentOwner = { id: string; person_id: string | null; file_sha256: string };

/** The document if it belongs to the weekend and the person may read it (F6.7). */
function readableDocument(ctx: Context, weekendId: string, documentId: string): DocumentOwner {
  const role = authorize(ctx, weekendId, 'weekend.read');
  const row = getRow<DocumentOwner>(
    ctx.db,
    `SELECT d.id, pa.person_id, d.file_sha256 FROM program_document d
     JOIN program_item i ON i.id = d.item_id
     LEFT JOIN participation pa ON pa.id = d.participation_id
     WHERE d.id = ? AND i.weekend_id = ?`,
    documentId,
    weekendId,
  );
  if (!row) throw notFound('Document');
  if (
    row.person_id !== null &&
    row.person_id !== ctx.actor.personId &&
    !can(ctx.actor, 'document.others', role, ctx.viaKey ?? false)
  ) {
    throw forbidden();
  }
  return row;
}

/** Deletes a document: a shared one organizers, a personal one its person and the organizers. */
export function deleteDocument(
  ctx: Context,
  weekendId: string,
  documentId: string,
): ProgramOverview {
  const row = readableDocument(ctx, weekendId, documentId);
  authorize(
    ctx,
    weekendId,
    row.person_id === null
      ? 'document.shared'
      : row.person_id === ctx.actor.personId
        ? 'document.own'
        : 'document.others',
  );
  assertOpen(ctx.db, weekendId);
  transaction(ctx.db, () => {
    run(ctx.db, 'DELETE FROM program_document WHERE id = ?', documentId);
    bumpVersion(ctx.db, weekendId);
  });
  return getProgram(ctx, weekendId);
}

/** The file of a document, located for streaming (N10); it has no public address (F6.7). */
export function readDocument(
  ctx: Context,
  weekendId: string,
  documentId: string,
): { file: string; type: string; size: number } {
  const row = readableDocument(ctx, weekendId, documentId);
  return ctx.files.locate(ctx.db, row.file_sha256);
}
