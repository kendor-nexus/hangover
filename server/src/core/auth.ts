import {
  dayIn,
  DEVICE_NAME_MAX,
  normalizeLoginCode,
  UNKNOWN_DEVICE,
  uuidv7,
  type Actor,
  type DeviceSession,
  type Person,
} from '@hangover/shared';
import { allRows, getRow, run, transaction, type Database } from '../db/database.ts';
import type { Job } from '../jobs/scheduler.ts';
import { hashSecret, newLoginCode, newSecret } from './secrets.ts';

/** Sessions last 400 days and extend when used (F1.2). */
export const SESSION_DAYS = 400;
/** Login codes are valid ten minutes and once (F1.5). */
const LOGIN_CODE_MINUTES = 10;

const DAY = 86_400_000;

type PersonRow = { person_id: string; name: string; is_admin: number };
const toPerson = (row: PersonRow): Person => ({
  id: row.person_id,
  name: row.name,
  isAdmin: row.is_admin === 1,
});

/**
 * The secret travels in the fragment, which browsers send neither to the server nor as referrer;
 * the page of the link reads it and posts it (docs/03-arch.md, Sign-in).
 */
export const inviteUrl = (baseUrl: string, token: string) => `${baseUrl}/e#${token}`;

/** A new session for a person; returns the secret for the cookie. */
export type SignIn = { token: string; person: Person; expiresAt: string };

/** A signed-in device as seen by the API. */
export type Authenticated = {
  actor: Actor;
  person: Person;
  sessionId: string;
  inviteId: string;
  /** New expiry when this request extended the session, so the cookie is written again. */
  renewedUntil: string | null;
};

/**
 * Inserts a link and revokes the old one; every session, code and key of the person ends, so she
 * notices a replaced link on all her devices (F1.4, F4.8) and a leaked link leaves no key behind
 * (F11.4). Inside a transaction; returns the secret and the number of deleted keys.
 */
function replaceInviteRow(
  db: Database,
  personId: string,
  now: Date,
): { token: string; keys: number } {
  run(
    db,
    'UPDATE invite SET revoked_at = ? WHERE person_id = ? AND revoked_at IS NULL',
    now.toISOString(),
    personId,
  );
  run(db, 'DELETE FROM session WHERE person_id = ?', personId);
  run(db, 'DELETE FROM login_code WHERE person_id = ?', personId);
  const keys = run(db, 'DELETE FROM api_key WHERE person_id = ?', personId);
  const token = newSecret();
  run(
    db,
    'INSERT INTO invite (id, person_id, token_hash, created_at) VALUES (?, ?, ?, ?)',
    uuidv7(now.getTime()),
    personId,
    hashSecret(token),
    now.toISOString(),
  );
  return { token, keys };
}

/**
 * Creates the invitation link of a person and returns its secret. An existing link is revoked,
 * and with it every device signed in through it and every key of the person (F1.4).
 */
export function createInvite(db: Database, personId: string, now: Date): string {
  // Within an open transaction, such as creating a person, this joins it.
  return transaction(db, () => replaceInviteRow(db, personId, now)).token;
}

function activeInvite(db: Database, token: string) {
  return getRow<PersonRow & { invite_id: string }>(
    db,
    `SELECT i.id AS invite_id, p.id AS person_id, p.name, p.is_admin
     FROM invite i JOIN person p ON p.id = i.person_id
     WHERE i.token_hash = ? AND i.revoked_at IS NULL`,
    hashSecret(token),
  );
}

/** Name for the page of an invitation link; signs nobody in, so link previews do nothing (F1.1). */
export function readInvite(db: Database, token: string): { name: string } | null {
  const invite = activeInvite(db, token);
  return invite ? { name: invite.name } : null;
}

function createSession(
  db: Database,
  person: Person,
  inviteId: string,
  now: Date,
  device: string,
): SignIn {
  const token = newSecret();
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * DAY).toISOString();
  run(
    db,
    `INSERT INTO session
       (id, person_id, invite_id, token_hash, created_at, last_used_at, expires_at, device_name)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    uuidv7(now.getTime()),
    person.id,
    inviteId,
    hashSecret(token),
    now.toISOString(),
    now.toISOString(),
    expiresAt,
    device.slice(0, DEVICE_NAME_MAX),
  );
  return { token, person, expiresAt };
}

/**
 * «Sign in» on the page of an invitation link: signs this device in without a password (F1.1),
 * under the device name derived from its user agent (F1.6).
 */
export function signInWithInvite(
  db: Database,
  token: string,
  now: Date,
  device: string = UNKNOWN_DEVICE,
): SignIn | null {
  const invite = activeInvite(db, token);
  return invite ? createSession(db, toPerson(invite), invite.invite_id, now, device) : null;
}

/** Checks a session cookie and extends the session, at most once a day (F1.2). */
export function authenticate(db: Database, token: string, now: Date): Authenticated | null {
  const row = getRow<
    PersonRow & { id: string; invite_id: string; last_used_at: string; expires_at: string }
  >(
    db,
    `SELECT s.id, s.invite_id, s.last_used_at, s.expires_at, p.id AS person_id, p.name, p.is_admin
     FROM session s JOIN person p ON p.id = s.person_id
     WHERE s.token_hash = ?`,
    hashSecret(token),
  );
  if (!row || row.expires_at <= now.toISOString()) return null;
  let renewedUntil: string | null = null;
  if (now.getTime() - Date.parse(row.last_used_at) >= DAY) {
    renewedUntil = new Date(now.getTime() + SESSION_DAYS * DAY).toISOString();
    run(
      db,
      'UPDATE session SET last_used_at = ?, expires_at = ? WHERE id = ?',
      now.toISOString(),
      renewedUntil,
      row.id,
    );
  }
  const person = toPerson(row);
  return {
    actor: { personId: person.id, isAdmin: person.isAdmin },
    person,
    sessionId: row.id,
    inviteId: row.invite_id,
    renewedUntil,
  };
}

/**
 * Deletes a session and the open login codes of its person: a code does not know which session
 * fetched it, so a device signed out could otherwise come back with it (F1.6).
 */
function endSession(db: Database, where: string, ...params: string[]): boolean {
  return transaction(db, () => {
    const row = getRow<{ person_id: string }>(
      db,
      `SELECT person_id FROM session WHERE ${where}`,
      ...params,
    );
    if (!row) return false;
    run(db, `DELETE FROM session WHERE ${where}`, ...params);
    run(db, 'DELETE FROM login_code WHERE person_id = ?', row.person_id);
    return true;
  });
}

export function signOut(db: Database, token: string): void {
  endSession(db, 'token_hash = ?', hashSecret(token));
}

type SessionRow = { id: string; device_name: string; created_at: string; last_used_at: string };

/**
 * Signed-in devices of the person of this session, this one first, then by last use (F1.6).
 * Neither secret nor checksum leaves this function.
 */
export function listSessions(db: Database, device: Authenticated, now: Date): DeviceSession[] {
  return allRows<SessionRow>(
    db,
    `SELECT id, device_name, created_at, last_used_at FROM session
     WHERE person_id = ? AND expires_at > ?
     ORDER BY id = ? DESC, last_used_at DESC, created_at DESC, id`,
    device.person.id,
    now.toISOString(),
    device.sessionId,
  ).map((row) => ({
    id: row.id,
    deviceName: row.device_name,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    current: row.id === device.sessionId,
  }));
}

/**
 * Signs one device of the person out (F1.6); the id is looked up among her own sessions only, so
 * another person's session counts as missing. Open login codes of the person expire with it.
 * Returns false when nothing was deleted.
 */
export function deleteSession(db: Database, device: Authenticated, sessionId: string): boolean {
  return endSession(db, 'id = ? AND person_id = ?', sessionId, device.person.id);
}

/**
 * Login code for the app on the home screen (F1.5). It belongs to the link of the device
 * showing it, so replacing that link locks the new session as well (F1.4).
 */
export function issueLoginCode(
  db: Database,
  device: { person: Person; inviteId: string },
  now: Date,
): { code: string; expiresAt: string } {
  run(db, 'DELETE FROM login_code WHERE expires_at <= ?', now.toISOString());
  run(db, 'DELETE FROM login_code WHERE person_id = ?', device.person.id);
  const code = newLoginCode();
  const expiresAt = new Date(now.getTime() + LOGIN_CODE_MINUTES * 60_000).toISOString();
  run(
    db,
    'INSERT INTO login_code (code_hash, person_id, invite_id, expires_at) VALUES (?, ?, ?, ?)',
    hashSecret(normalizeLoginCode(code)!),
    device.person.id,
    device.inviteId,
    expiresAt,
  );
  return { code, expiresAt };
}

/** Login code shown on the page of an invitation link (F1.5). */
export function issueLoginCodeForInvite(db: Database, token: string, now: Date) {
  const invite = activeInvite(db, token);
  return invite
    ? issueLoginCode(db, { person: toPerson(invite), inviteId: invite.invite_id }, now)
    : null;
}

/** Signs the app on the home screen in with a login code; the code is used up (F1.5, F1.6). */
export function signInWithCode(
  db: Database,
  input: string,
  now: Date,
  device: string = UNKNOWN_DEVICE,
): SignIn | null {
  const code = normalizeLoginCode(input);
  if (!code) return null;
  return transaction(db, () => {
    const row = getRow<PersonRow & { code_hash: string; invite_id: string; expires_at: string }>(
      db,
      `SELECT c.code_hash, c.invite_id, c.expires_at, p.id AS person_id, p.name, p.is_admin
       FROM login_code c
       JOIN invite i ON i.id = c.invite_id AND i.revoked_at IS NULL
       JOIN person p ON p.id = c.person_id
       WHERE c.code_hash = ?`,
      hashSecret(code),
    );
    if (!row) return null;
    run(db, 'DELETE FROM login_code WHERE code_hash = ?', row.code_hash);
    if (row.expires_at <= now.toISOString()) return null;
    return createSession(db, toPerson(row), row.invite_id, now, device);
  });
}

/** Deletes expired sessions and login codes (F1.7); returns how many of each went. */
export function removeExpiredAccess(db: Database, now: Date): { sessions: number; codes: number } {
  const at = now.toISOString();
  return transaction(db, () => ({
    sessions: run(db, 'DELETE FROM session WHERE expires_at <= ?', at),
    codes: run(db, 'DELETE FROM login_code WHERE expires_at <= ?', at),
  }));
}

/**
 * Job of F1.7: the scheduler calls it every minute, it deletes once per calendar day in the time
 * zone TZ, after the start and then with the first minute of each new day.
 */
export function expiredAccessJob(): Job {
  let doneOn: string | null = null;
  return ({ db, now, timeZone, log }) => {
    const day = dayIn(now, timeZone);
    if (day === doneOn) return;
    const removed = removeExpiredAccess(db, now);
    doneOn = day;
    if (removed.sessions + removed.codes > 0) log.info(removed, 'expired sessions removed');
  };
}

/**
 * First start (docs/03-arch.md, Sign-in): without persons the administrator is created, and the
 * secret of his link is returned once for the log. Later starts return null.
 */
export function bootstrapAdmin(db: Database, now: Date): string | null {
  return transaction(db, () => {
    if (getRow(db, 'SELECT 1 FROM person LIMIT 1')) return null;
    const id = uuidv7(now.getTime());
    run(
      db,
      'INSERT INTO person (id, name, is_admin, created_at) VALUES (?, ?, 1, ?)',
      id,
      'Administrator',
      now.toISOString(),
    );
    return replaceInviteRow(db, id, now).token;
  });
}

/**
 * Command `admin-link` (docs/06-cicd.md): replaces the link of the first administrator, which
 * signs out his devices and deletes his keys (F1.4), and returns the new secret with the number of
 * deleted keys; null without an administrator.
 */
export function replaceAdminInvite(
  db: Database,
  now: Date,
): { name: string; token: string; keys: number } | null {
  return transaction(db, () => {
    const admin = getRow<{ id: string; name: string }>(
      db,
      'SELECT id, name FROM person WHERE is_admin = 1 ORDER BY created_at, id LIMIT 1',
    );
    return admin ? { name: admin.name, ...replaceInviteRow(db, admin.id, now) } : null;
  });
}
