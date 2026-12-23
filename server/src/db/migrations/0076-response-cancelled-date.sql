-- Module Zusagen: date the responses were given for after the date was cancelled (#21, F3.5, F5.3).
-- A row lives from cancelling until the next fixing: another date clears the answers kept by hand,
-- the same date leaves them. It refers to the weekend only, so a rollback ignores it.

CREATE TABLE response_cancelled_date (
  weekend_id TEXT PRIMARY KEY REFERENCES weekend (id),
  starts_on TEXT NOT NULL,
  ends_on TEXT NOT NULL
) STRICT;
