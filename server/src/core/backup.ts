import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { addDays, can, dayIn, timeOf, type BackupInfo } from '@hangover/shared';
import { iterateRows, openDatabase, runScript, vacuumInto, type Database } from '../db/database.ts';
import type { Job } from '../jobs/scheduler.ts';
import type { Context } from './context.ts';
import { forbidden, notFound } from './errors.ts';

/** Backups of this many days are kept, counted by date and not by number of files (N2). */
export const BACKUP_DAYS = 14;
/** Local time from which the job writes the backup of the day (docs/06-cicd.md, Backup and restore). */
const BACKUP_FROM = '03:30';
/** A last backup older than this is stale and the administrator gets a warning (N2b). */
const BACKUP_STALE_MS = 2 * 86_400_000;

/** The last backup was written more than two days before `now` (N2b). */
export const isBackupStale = (createdAt: string, now: Date) =>
  now.getTime() - Date.parse(createdAt) > BACKUP_STALE_MS;

const PARTIAL = /^hangover-\d{4}-\d{2}-\d{2}\.db\.\d+\.part$/;
const NAME = /^hangover-(\d{4}-\d{2}-\d{2})\.db$/;

const fileName = (day: string) => `hangover-${day}.db`;

/**
 * Writes the copy of the database for `day` into `dir`: VACUUM INTO makes a consistent copy
 * without the free pages of old data, then the copy loses all votes (F4.8) with secure_delete and
 * is compacted again, so no vote stays in any page of the file. The file gets its name only when
 * it is complete.
 */
export function writeBackup(db: Database, dir: string, day: string): string {
  mkdirSync(dir, { recursive: true });
  const target = path.join(dir, fileName(day));
  const partial = `${target}.${process.pid}.part`;
  rmSync(partial, { force: true });
  vacuumInto(db, partial);
  const copy = openDatabase(partial);
  try {
    runScript(
      copy,
      `
      PRAGMA journal_mode = DELETE;
      PRAGMA secure_delete = ON;
      DELETE FROM vote;
      VACUUM;
    `,
    );
  } catch (error) {
    copy.close();
    rmSync(partial, { force: true });
    throw error;
  }
  copy.close();
  renameSync(partial, target);
  return target;
}

/** Backups and files are for the copy at home and need the right backup.read (N2, N2a). */
function assertBackupReader(ctx: Context): void {
  if (!can(ctx.actor, 'backup.read', null, ctx.viaKey ?? false)) throw forbidden();
}

/** The last backup in `dir` and its path; not found without folder or backup (N2). */
export function latestBackup(
  ctx: Context,
  dir: string | null,
): { last: Omit<BackupInfo, 'stale'>; file: string } {
  assertBackupReader(ctx);
  const last = dir ? listBackups(dir)[0] : undefined;
  if (!dir || !last) throw notFound('Backup');
  return { last, file: path.join(dir, last.name) };
}

/** Checksum, type and size of every recorded file, one at a time, for the copy at home (N2a). */
export function fileDirectory(
  ctx: Context,
): Iterable<{ sha256: string; type: string; size: number }> {
  assertBackupReader(ctx);
  return iterateRows(ctx.db, 'SELECT sha256, type, size FROM file ORDER BY sha256');
}

/** Path, type and size of one recorded file for the copy at home, to stream it (N2a). */
export function locateFile(ctx: Context, sha256: string) {
  assertBackupReader(ctx);
  return ctx.files.locate(ctx.db, sha256);
}

/** Backups in `dir`, the newest first. */
export function listBackups(dir: string): Omit<BackupInfo, 'stale'>[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .flatMap((name) => {
      const day = NAME.exec(name)?.[1];
      if (!day) return [];
      const stat = statSync(path.join(dir, name));
      // A copied or restored file gets a new mtime: it is never newer than the day in its name (N2b).
      const end = Date.parse(`${addDays(day, 1)}T00:00:00Z`);
      const createdAt = new Date(Math.min(stat.mtime.getTime(), end)).toISOString();
      return [{ name, day, size: stat.size, createdAt }];
    })
    .sort((a, b) => b.day.localeCompare(a.day));
}

/** Deletes the backups of days before the last `BACKUP_DAYS` days, however many files that is. */
function pruneBackups(dir: string, today: string): void {
  // First day whose backup is still kept on `today`: the last BACKUP_DAYS days count.
  const limit = addDays(today, -(BACKUP_DAYS - 1));
  for (const old of listBackups(dir)) {
    if (old.day < limit) rmSync(path.join(dir, old.name), { force: true });
  }
}

/** Removes partial copies a stopped run left behind; none can belong to a running write here. */
function removeLeftovers(dir: string): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    if (PARTIAL.test(name)) rmSync(path.join(dir, name), { force: true });
  }
}

/** Job of every minute: from BACKUP_FROM on, writes the backup of the day once (N2). */
export function backupJob(dir: string): Job {
  return ({ db, now, timeZone, log }) => {
    const day = dayIn(now, timeZone);
    if (timeOf(now.toISOString(), timeZone) < BACKUP_FROM) return;
    if (existsSync(path.join(dir, fileName(day)))) return;
    removeLeftovers(dir);
    writeBackup(db, dir, day);
    pruneBackups(dir, day);
    log.info({ day }, 'backup written');
  };
}
