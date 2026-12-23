-- Module Zusagen: answer and note of a participation to the weekend (#5, F5).
-- A row exists while an answer or a note is set; it disappears with the participation.

CREATE TABLE response (
  participation_id TEXT PRIMARY KEY REFERENCES participation (id) ON DELETE CASCADE,
  answer TEXT CHECK (answer IN ('yes', 'maybe', 'no')),
  note TEXT,
  updated_at TEXT NOT NULL,
  CHECK (answer IS NOT NULL OR note IS NOT NULL)
) STRICT;
