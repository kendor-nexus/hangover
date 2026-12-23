-- Module Programm (#8, F6): items of a weekend, sign-ups to excursions and documents. Moments are
-- UTC, `tz` is the time zone of the place in which day and time of an item are read.

CREATE TABLE program_item (
  id TEXT PRIMARY KEY,
  weekend_id TEXT NOT NULL REFERENCES weekend (id),
  kind TEXT NOT NULL CHECK (kind IN ('flight', 'hotel', 'excursion')),
  title TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT,
  tz TEXT NOT NULL,
  place TEXT,
  flight_no TEXT,
  booking_no TEXT,
  cost TEXT,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (ends_at IS NULL OR ends_at >= starts_at)
) STRICT;
CREATE INDEX program_item_weekend ON program_item (weekend_id, starts_at);

-- A row per person who answered; without a row a person counts as not attending.
CREATE TABLE program_attendance (
  item_id TEXT NOT NULL REFERENCES program_item (id) ON DELETE CASCADE,
  participation_id TEXT NOT NULL REFERENCES participation (id) ON DELETE CASCADE,
  attending INTEGER NOT NULL CHECK (attending IN (0, 1)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (item_id, participation_id)
) STRICT;

-- Without participation the document is for all; with it only for that person and the organizers.
CREATE TABLE program_document (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES program_item (id) ON DELETE CASCADE,
  participation_id TEXT REFERENCES participation (id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  file_sha256 TEXT NOT NULL REFERENCES file (sha256),
  created_by TEXT NOT NULL REFERENCES person (id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
-- One personal document per person and item, replaced in place (F6.6).
CREATE UNIQUE INDEX program_document_personal
  ON program_document (item_id, participation_id) WHERE participation_id IS NOT NULL;
