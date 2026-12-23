-- Module Termin: date proposals of a weekend and the answers of the participants (#5, F3).
-- Answers disappear with their participation or proposal.

CREATE TABLE date_option (
  id TEXT PRIMARY KEY,
  weekend_id TEXT NOT NULL REFERENCES weekend (id),
  starts_on TEXT NOT NULL,
  ends_on TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (weekend_id, starts_on, ends_on),
  CHECK (ends_on >= starts_on)
) STRICT;

CREATE TABLE date_answer (
  option_id TEXT NOT NULL REFERENCES date_option (id) ON DELETE CASCADE,
  participation_id TEXT NOT NULL REFERENCES participation (id) ON DELETE CASCADE,
  answer TEXT NOT NULL CHECK (answer IN ('yes', 'ifneeded', 'no')),
  PRIMARY KEY (option_id, participation_id)
) STRICT;
CREATE INDEX date_answer_participation ON date_answer (participation_id);
