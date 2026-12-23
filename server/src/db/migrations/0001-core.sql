-- Core of the app: persons and access, weekends with their participants, history (#3).
-- Secrets are stored as SHA-256 hex only (docs/03-arch.md, Datenmodell). Times are UTC ISO strings,
-- calendar dates YYYY-MM-DD.

CREATE TABLE person (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),
  created_at TEXT NOT NULL
) STRICT;

-- Invitation links; replacing one revokes it and keeps the row (F1.4).
CREATE TABLE invite (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES person (id),
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  revoked_at TEXT
) STRICT;
CREATE UNIQUE INDEX invite_active ON invite (person_id) WHERE revoked_at IS NULL;

-- Signed-in devices, each tied to the link it came from, also through a login code (F1.4, F1.5).
CREATE TABLE session (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES person (id),
  invite_id TEXT NOT NULL REFERENCES invite (id),
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
) STRICT;
CREATE INDEX session_invite ON session (invite_id);

-- Login codes for the app on the home screen, valid once (F1.5).
CREATE TABLE login_code (
  code_hash TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES person (id),
  invite_id TEXT NOT NULL REFERENCES invite (id),
  expires_at TEXT NOT NULL
) STRICT;
CREATE INDEX login_code_invite ON login_code (invite_id);

CREATE TABLE weekend (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  starts_on TEXT,
  ends_on TEXT,
  destination TEXT,
  conditions TEXT,
  dates_mode TEXT NOT NULL DEFAULT 'app' CHECK (dates_mode IN ('app', 'external')),
  responses_mode TEXT NOT NULL DEFAULT 'app' CHECK (responses_mode IN ('app', 'external')),
  destination_mode TEXT NOT NULL DEFAULT 'app' CHECK (destination_mode IN ('app', 'external')),
  poll_confirms INTEGER NOT NULL DEFAULT 0 CHECK (poll_confirms IN (0, 1)),
  created_at TEXT NOT NULL,
  closed_at TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  CHECK ((starts_on IS NULL) = (ends_on IS NULL)),
  CHECK (ends_on >= starts_on)
) STRICT;

-- Participation (Teilnahme) of a person in a weekend; modules refer to it.
CREATE TABLE participation (
  id TEXT PRIMARY KEY,
  weekend_id TEXT NOT NULL REFERENCES weekend (id),
  person_id TEXT NOT NULL REFERENCES person (id),
  role TEXT NOT NULL CHECK (role IN ('participant', 'organizer')),
  UNIQUE (weekend_id, person_id)
) STRICT;
CREATE INDEX participation_person ON participation (person_id);

-- History (Verlauf), written by the modules in the transaction of the change (F7.19, F11.6).
CREATE TABLE history_entry (
  id TEXT PRIMARY KEY,
  weekend_id TEXT NOT NULL REFERENCES weekend (id),
  at TEXT NOT NULL,
  person_id TEXT NOT NULL REFERENCES person (id),
  action TEXT NOT NULL CHECK (action IN ('created', 'updated', 'deleted')),
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  subject_label TEXT NOT NULL,
  changes TEXT NOT NULL DEFAULT '[]',
  via_key INTEGER NOT NULL DEFAULT 0 CHECK (via_key IN (0, 1))
) STRICT;
CREATE INDEX history_entry_weekend ON history_entry (weekend_id, at);

-- History entries can be neither changed nor deleted (D7).
CREATE TRIGGER history_entry_no_update BEFORE UPDATE ON history_entry
BEGIN
  SELECT RAISE(ABORT, 'history entries cannot be changed (D7)');
END;
CREATE TRIGGER history_entry_no_delete BEFORE DELETE ON history_entry
BEGIN
  SELECT RAISE(ABORT, 'history entries cannot be deleted (D7)');
END;
