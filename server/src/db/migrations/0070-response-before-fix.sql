-- Module Zusagen: answer of a response before fixing the date took over the poll (#21, F3.5, F5.3).
-- A row lives from fixing until the date is cancelled or the response is changed by hand; existed
-- tells whether a response row was there before. It disappears with the participation.

CREATE TABLE response_before_fix (
  participation_id TEXT PRIMARY KEY REFERENCES participation (id) ON DELETE CASCADE,
  answer TEXT CHECK (answer IN ('yes', 'maybe', 'no')),
  existed INTEGER NOT NULL CHECK (existed IN (0, 1))
) STRICT;
