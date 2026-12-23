import { uuidv7, type HistoryChange, type HistoryEntry } from '@hangover/shared';
import { allRows, run } from '../db/database.ts';
import type { Context } from './context.ts';
import { authorize } from './weekends.ts';

/** Change to record; person, time and «via AI» come from the context. */
export type NewHistoryEntry = {
  weekendId: string;
  action: HistoryEntry['action'];
  subjectType: string;
  subjectId: string;
  subjectLabel: string;
  changes?: HistoryChange[];
};

/**
 * Writes an entry of the history. Modules call it inside the transaction of their
 * change, so both happen or neither; the database refuses to change or delete it (D7).
 */
export function recordHistory(ctx: Context, entry: NewHistoryEntry): void {
  run(
    ctx.db,
    `INSERT INTO history_entry (id, weekend_id, at, person_id, action, subject_type, subject_id,
       subject_label, changes, via_key)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    uuidv7(ctx.now.getTime()),
    entry.weekendId,
    ctx.now.toISOString(),
    ctx.actor.personId,
    entry.action,
    entry.subjectType,
    entry.subjectId,
    entry.subjectLabel,
    JSON.stringify(entry.changes ?? []),
    ctx.viaKey ? 1 : 0,
  );
}

type Row = {
  id: string;
  at: string;
  person_id: string;
  person_name: string;
  action: HistoryEntry['action'];
  subject_type: string;
  subject_id: string;
  subject_label: string;
  changes: string;
  via_key: number;
};

/** History of a weekend, newest first, for everybody who may read the weekend. */
export function listHistory(ctx: Context, weekendId: string): HistoryEntry[] {
  authorize(ctx, weekendId, 'weekend.read');
  return allRows<Row>(
    ctx.db,
    `SELECT h.*, p.name AS person_name FROM history_entry h JOIN person p ON p.id = h.person_id
     WHERE h.weekend_id = ?
     ORDER BY h.at DESC, h.id DESC`,
    weekendId,
  ).map((row) => ({
    id: row.id,
    at: row.at,
    personId: row.person_id,
    personName: row.person_name,
    action: row.action,
    subjectType: row.subject_type,
    subjectId: row.subject_id,
    subjectLabel: row.subject_label,
    changes: JSON.parse(row.changes) as HistoryChange[],
    viaKey: row.via_key === 1,
  }));
}
