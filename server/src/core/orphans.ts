import type { FileReferences, FileStore } from './files.ts';
import { SHA256 } from './files.ts';
import type { Database } from '../db/database.ts';
import { allRows, run } from '../db/database.ts';

/**
 * How long a file may lie unused before it counts as orphaned; covers a running upload. The job
 * runs every minute, so a file goes within this time plus one minute, at most an hour (N9).
 */
export const ORPHAN_GRACE_MS = 59 * 60_000;

type Log = { error: (details: object, message: string) => void };

/**
 * Removes the files under files/ that no module names any more and the leftovers of uploads (N9).
 * A file counts only after the grace period, by its row in `file` and by its date in the folder.
 * The row goes first: every table with files points to it by a foreign key, so a module that
 * forgot to report its checksums makes the deletion fail instead of losing its files.
 */
export function removeOrphanFiles(
  env: { db: Database; files: FileStore; now: Date; log?: Log },
  references: readonly FileReferences[],
  graceMs = ORPHAN_GRACE_MS,
): { removed: number } {
  const limit = env.now.getTime() - graceMs;
  const used = new Set<string>();
  for (const report of references) for (const sha256 of report(env.db)) used.add(sha256);
  let removed = 0;
  const rows = allRows<{ sha256: string; created_at: string }>(
    env.db,
    'SELECT sha256, created_at FROM file',
  );
  const known = new Set(rows.map((row) => row.sha256));
  for (const row of rows) {
    if (used.has(row.sha256) || Date.parse(row.created_at) > limit) continue;
    try {
      run(env.db, 'DELETE FROM file WHERE sha256 = ?', row.sha256);
    } catch (error) {
      env.log?.error({ err: error, sha256: row.sha256 }, 'file is referenced but not reported');
      continue;
    }
    env.files.remove(row.sha256);
    removed++;
  }
  for (const entry of env.files.list()) {
    const stray = !(SHA256.test(entry.name) && known.has(entry.name));
    if (stray && entry.modifiedMs <= limit) {
      env.files.remove(entry.name);
      removed++;
    }
  }
  return { removed };
}
