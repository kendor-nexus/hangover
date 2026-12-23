-- Orders from the queues of the devices (#7, F10.3): a known id is only confirmed, so a repeated
-- order changes nothing. The row is written in the transaction of the change it made.

CREATE TABLE mutation (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES person (id),
  weekend_id TEXT NOT NULL REFERENCES weekend (id),
  type TEXT NOT NULL,
  applied_at TEXT NOT NULL
) STRICT;
CREATE INDEX mutation_weekend ON mutation (weekend_id);
