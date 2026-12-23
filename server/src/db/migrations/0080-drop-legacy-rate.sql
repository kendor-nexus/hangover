-- Rates live only in billionths of a franc per unit (#51, docs/03-arch.md, Data model). Second
-- exception to additive migrations (docs/04-impl.md, Persistence): the column `rate` in millionths
-- and its two triggers of 0074 go, so v0.7.0 no longer runs; a rollback to v0.7.0 only via the
-- backup taken before the update (docs/06-cicd.md, Verification and rollback).
DROP TRIGGER IF EXISTS expense_rate_billionths_insert;
DROP TRIGGER IF EXISTS expense_rate_billionths_update;

-- Rebuilt instead of DROP COLUMN, so that `rate_billionths` becomes NOT NULL. Nothing references
-- the table, and the triggers are gone, so the rebuild runs with foreign keys on.
CREATE TABLE expense_rate_new (
  weekend_id TEXT NOT NULL REFERENCES weekend (id),
  currency TEXT NOT NULL,
  -- Billionths of a franc per unit (#18).
  rate_billionths INTEGER NOT NULL CHECK (rate_billionths > 0),
  -- Day of the rate of the exchange service; null when an organizer entered it.
  rate_date TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (weekend_id, currency)
) STRICT;

-- The triggers of 0074 filled every row; the millionths × 1000 only guard against a gap.
INSERT INTO expense_rate_new (weekend_id, currency, rate_billionths, rate_date, updated_at)
SELECT weekend_id, currency, COALESCE(rate_billionths, rate * 1000), rate_date, updated_at
FROM expense_rate;

DROP TABLE expense_rate;

ALTER TABLE expense_rate_new RENAME TO expense_rate;
