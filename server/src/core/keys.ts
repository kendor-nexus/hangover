import {
  can,
  KEY_PREFIX,
  uuidv7,
  type Actor,
  type ApiKey,
  type CreateKey,
  type KeyAccess,
  type Person,
} from '@hangover/shared';
import { allRows, getRow, run, type Database } from '../db/database.ts';
import type { Context } from './context.ts';
import { forbidden, notFound } from './errors.ts';
import { hashSecret, newSecret } from './secrets.ts';

/** The last use is written at most once a minute, so reading does not write every time. */
const LAST_USE_STEP_MS = 60_000;

/** A request signed in with a key of an AI: it acts as its person (F11.3). */
export type KeyAuthenticated = {
  actor: Actor;
  person: Person;
  keyId: string;
  access: KeyAccess;
};

type KeyRow = {
  id: string;
  name: string;
  person_id: string;
  person_name: string;
  access: KeyAccess;
  created_at: string;
  last_used_at: string | null;
};

const SELECT_KEYS = `SELECT k.id, k.name, k.person_id, p.name AS person_name, k.access, k.created_at,
  k.last_used_at FROM api_key k JOIN person p ON p.id = k.person_id`;

const toKey = (row: KeyRow): ApiKey => ({
  id: row.id,
  name: row.name,
  personId: row.person_id,
  personName: row.person_name,
  access: row.access,
  createdAt: row.created_at,
  lastUsedAt: row.last_used_at,
});

function requireRight(ctx: Context): void {
  if (!can(ctx.actor, 'key.manage', null, ctx.viaKey ?? false)) throw forbidden();
}

/** All keys, the oldest first; only the administrator manages them (rights table). */
export function listKeys(ctx: Context): ApiKey[] {
  requireRight(ctx);
  return allRows<KeyRow>(ctx.db, `${SELECT_KEYS} ORDER BY k.created_at, k.id`).map(toKey);
}

/**
 * Creates a key acting on behalf of the administrator creating it and returns its secret, which
 * only this answer shows; the database keeps its checksum (F11.3).
 */
export function createKey(ctx: Context, input: CreateKey): { key: ApiKey; secret: string } {
  requireRight(ctx);
  const id = uuidv7(ctx.now.getTime());
  const secret = `${KEY_PREFIX}${newSecret()}`;
  run(
    ctx.db,
    `INSERT INTO api_key (id, person_id, name, access, token_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    id,
    ctx.actor.personId,
    input.name.trim(),
    input.access,
    hashSecret(secret),
    ctx.now.toISOString(),
  );
  const row = getRow<KeyRow>(ctx.db, `${SELECT_KEYS} WHERE k.id = ?`, id)!;
  return { key: toKey(row), secret };
}

/** Deletes a key; the next request with it is refused, through API and MCP alike (F11.4). */
export function deleteKey(ctx: Context, keyId: string): void {
  requireRight(ctx);
  if (run(ctx.db, 'DELETE FROM api_key WHERE id = ?', keyId) === 0) throw notFound('Key');
}

/** Checks the secret of a key and notes its use, at most once a minute. */
export function authenticateKey(db: Database, secret: string, now: Date): KeyAuthenticated | null {
  if (!secret.startsWith(KEY_PREFIX)) return null;
  const row = getRow<{
    id: string;
    access: KeyAccess;
    last_used_at: string | null;
    person_id: string;
    name: string;
    is_admin: number;
  }>(
    db,
    `SELECT k.id, k.access, k.last_used_at, p.id AS person_id, p.name, p.is_admin
     FROM api_key k JOIN person p ON p.id = k.person_id
     WHERE k.token_hash = ?`,
    hashSecret(secret),
  );
  if (!row) return null;
  if (!row.last_used_at || now.getTime() - Date.parse(row.last_used_at) >= LAST_USE_STEP_MS) {
    run(db, 'UPDATE api_key SET last_used_at = ? WHERE id = ?', now.toISOString(), row.id);
  }
  const person: Person = { id: row.person_id, name: row.name, isAdmin: row.is_admin === 1 };
  return {
    actor: { personId: person.id, isAdmin: person.isAdmin },
    person,
    keyId: row.id,
    access: row.access,
  };
}
