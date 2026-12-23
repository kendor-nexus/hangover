import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

/** The only module that imports node:sqlite, so a switch to better-sqlite3 stays here (R2). */
export type Database = DatabaseSync;
export type SqlValue = SQLInputValue;

export function openDatabase(file: string): Database {
  const db = new DatabaseSync(file);
  // temp_store: the read-only image has no folder for temporary files besides /data, so SQLite
  // keeps them in memory.
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA temp_store = MEMORY;
    PRAGMA foreign_keys = ON;
    PRAGMA secure_delete = ON;
    PRAGMA busy_timeout = 5000;
  `);
  return db;
}

/**
 * Runs `fn` in one write transaction; an exception rolls everything back. Inside an open
 * transaction `fn` joins it, so an order of the queue and the change it makes commit together.
 */
export function transaction<T>(db: Database, fn: () => T): T {
  if (db.isTransaction) return fn();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/** First row of a query; the caller names the columns it selects as T. */
export function getRow<T>(db: Database, sql: string, ...params: SqlValue[]): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}

export function allRows<T>(db: Database, sql: string, ...params: SqlValue[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}

/**
 * Rows of a query one at a time, so a long list never sits in memory whole. The query runs while
 * the caller reads, so the rows must be read before the database changes or closes.
 */
export function iterateRows<T>(db: Database, sql: string, ...params: SqlValue[]): Iterable<T> {
  return db.prepare(sql).iterate(...params) as Iterable<T>;
}

/** Runs a statement and returns the number of changed rows. */
export function run(db: Database, sql: string, ...params: SqlValue[]): number {
  return Number(db.prepare(sql).run(...params).changes);
}

/** Runs one or more statements without parameters and without result, such as PRAGMA and VACUUM. */
export function runScript(db: Database, sql: string): void {
  db.exec(sql);
}

/** Writes a consistent copy of the database into `file`, without the free pages of old data. */
export function vacuumInto(db: Database, file: string): void {
  db.prepare('VACUUM INTO ?').run(file);
}
