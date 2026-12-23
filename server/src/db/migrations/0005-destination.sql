-- Module Ziel (#6, F4): destinations of the shortlist with their pictures, rounds with results per
-- destination, voters and votes, and the chosen destination (docs/03-arch.md, Datenmodell).

-- A pasted shortlist waits as preview until an organizer takes it (F4.10, F11.5).
CREATE TABLE destination (
  id TEXT PRIMARY KEY,
  weekend_id TEXT NOT NULL REFERENCES weekend (id),
  status TEXT NOT NULL CHECK (status IN ('preview', 'taken')),
  position INTEGER NOT NULL,
  city TEXT NOT NULL,
  country TEXT NOT NULL,
  character TEXT NOT NULL,
  summary TEXT NOT NULL,
  -- Rest of the profile as JSON after destinationInputSchema in shared.
  profile TEXT NOT NULL,
  images_pending INTEGER NOT NULL DEFAULT 0 CHECK (images_pending IN (0, 1)),
  -- Won but not bookable, with the reason shown to everybody (F4.19).
  unavailable_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX destination_weekend ON destination (weekend_id, status, position);

-- Picture suggestions with credit, at most one chosen (F4.12).
CREATE TABLE destination_image (
  id TEXT PRIMARY KEY,
  destination_id TEXT NOT NULL REFERENCES destination (id) ON DELETE CASCADE,
  file_sha256 TEXT NOT NULL REFERENCES file (sha256),
  source TEXT NOT NULL CHECK (source IN ('wikimedia', 'own')),
  title TEXT NOT NULL,
  author TEXT NOT NULL,
  license TEXT NOT NULL,
  source_url TEXT,
  position INTEGER NOT NULL,
  chosen INTEGER NOT NULL DEFAULT 0 CHECK (chosen IN (0, 1))
) STRICT;
CREATE INDEX destination_image_destination ON destination_image (destination_id, position);
CREATE UNIQUE INDEX destination_image_chosen ON destination_image (destination_id) WHERE chosen = 1;

CREATE TABLE vote_round (
  id TEXT PRIMARY KEY,
  weekend_id TEXT NOT NULL REFERENCES weekend (id),
  kind TEXT NOT NULL CHECK (kind IN ('preliminary', 'runoff', 'final', 'tiebreak')),
  started_at TEXT NOT NULL,
  deadline TEXT NOT NULL,
  ended_at TEXT,
  ended_by TEXT CHECK (ended_by IN ('deadline', 'complete', 'organizer')),
  -- Destinations each person picks in a runoff or tiebreak (B5, B6).
  picks INTEGER,
  -- Finalists set before a runoff, JSON list (B5).
  seeded TEXT NOT NULL DEFAULT '[]',
  CHECK ((ended_at IS NULL) = (ended_by IS NULL))
) STRICT;
CREATE INDEX vote_round_weekend ON vote_round (weekend_id, started_at);
CREATE UNIQUE INDEX vote_round_running ON vote_round (weekend_id) WHERE ended_at IS NULL;

-- Destinations of a round with the result after its end (D2) and the note of a lot (B5, B6).
CREATE TABLE round_entry (
  round_id TEXT NOT NULL REFERENCES vote_round (id),
  destination_id TEXT NOT NULL REFERENCES destination (id),
  position INTEGER NOT NULL,
  yes INTEGER,
  points INTEGER,
  vetoes INTEGER,
  votes INTEGER,
  lot INTEGER NOT NULL DEFAULT 0 CHECK (lot IN (0, 1)),
  drawn INTEGER NOT NULL DEFAULT 0 CHECK (drawn IN (0, 1)),
  vetoed_out INTEGER NOT NULL DEFAULT 0 CHECK (vetoed_out IN (0, 1)),
  PRIMARY KEY (round_id, destination_id)
) STRICT;

-- Who may vote, fixed at the start of the round (D1).
CREATE TABLE round_voter (
  round_id TEXT NOT NULL REFERENCES vote_round (id),
  person_id TEXT NOT NULL REFERENCES person (id),
  PRIMARY KEY (round_id, person_id)
) STRICT;

-- Votes exist only while their round runs; its end deletes them, secure_delete overwrites them
-- (D2, F4.8). Preliminary: value 1 yes, 0 no. Final: value is the place, veto marks the veto.
-- Runoff and tiebreak: one row per pick.
CREATE TABLE vote (
  round_id TEXT NOT NULL REFERENCES vote_round (id),
  person_id TEXT NOT NULL REFERENCES person (id),
  destination_id TEXT NOT NULL REFERENCES destination (id),
  value INTEGER NOT NULL,
  veto INTEGER NOT NULL DEFAULT 0 CHECK (veto IN (0, 1)),
  PRIMARY KEY (round_id, person_id, destination_id)
) STRICT;

-- The destination of the weekend and how it was found; the text stands in weekend.destination.
CREATE TABLE destination_decision (
  weekend_id TEXT PRIMARY KEY REFERENCES weekend (id),
  destination_id TEXT REFERENCES destination (id),
  how TEXT NOT NULL CHECK (how IN ('round', 'single', 'organizer', 'switch')),
  decided_at TEXT NOT NULL
) STRICT;
