-- Module Ausgaben (#9, F7): expenses with payers, shares and receipts, rates, payments, added
-- categories and notices of overwritten changes. Amounts are whole numbers in the smallest unit of
-- their currency, payments in rappen, rates in millionths of a franc per unit (docs/03-arch.md).
-- Payers, shares and payments refer to the participation without cascade, so a person with
-- expenses or payments cannot leave the weekend (D5).

CREATE TABLE expense (
  id TEXT PRIMARY KEY,
  weekend_id TEXT NOT NULL REFERENCES weekend (id),
  -- Running number in the weekend: the rest rappen start at its position (B8).
  seq INTEGER NOT NULL CHECK (seq >= 1),
  title TEXT NOT NULL,
  spent_on TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL,
  category TEXT,
  -- Excursion the expense was entered for (F6.5); no reference, the program is another module.
  program_item_id TEXT,
  created_by TEXT NOT NULL REFERENCES person (id),
  created_at TEXT NOT NULL,
  updated_by TEXT NOT NULL REFERENCES person (id),
  updated_at TEXT NOT NULL,
  -- Version of the weekend after the last change, to notice overwritten changes (F10.5).
  version INTEGER NOT NULL,
  UNIQUE (weekend_id, seq)
) STRICT;

CREATE TABLE expense_payer (
  expense_id TEXT NOT NULL REFERENCES expense (id) ON DELETE CASCADE,
  participation_id TEXT NOT NULL REFERENCES participation (id),
  -- The first payer carries the rest (F7.11, B7).
  position INTEGER NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  PRIMARY KEY (expense_id, participation_id)
) STRICT;
CREATE INDEX expense_payer_participation ON expense_payer (participation_id);

CREATE TABLE expense_share (
  expense_id TEXT NOT NULL REFERENCES expense (id) ON DELETE CASCADE,
  participation_id TEXT NOT NULL REFERENCES participation (id),
  amount INTEGER NOT NULL CHECK (amount >= 0),
  manual INTEGER NOT NULL CHECK (manual IN (0, 1)),
  -- Order of the last change by hand, larger is later (B11).
  changed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (expense_id, participation_id)
) STRICT;
CREATE INDEX expense_share_participation ON expense_share (participation_id);

CREATE TABLE expense_receipt (
  id TEXT PRIMARY KEY,
  expense_id TEXT NOT NULL REFERENCES expense (id) ON DELETE CASCADE,
  file_sha256 TEXT NOT NULL REFERENCES file (sha256),
  created_by TEXT NOT NULL REFERENCES person (id),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX expense_receipt_expense ON expense_receipt (expense_id);

CREATE TABLE expense_rate (
  weekend_id TEXT NOT NULL REFERENCES weekend (id),
  currency TEXT NOT NULL,
  rate INTEGER NOT NULL CHECK (rate > 0),
  -- Day of the rate of the exchange service; null when an organizer entered it.
  rate_date TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (weekend_id, currency)
) STRICT;

CREATE TABLE expense_payment (
  id TEXT PRIMARY KEY,
  weekend_id TEXT NOT NULL REFERENCES weekend (id),
  from_participation TEXT NOT NULL REFERENCES participation (id),
  to_participation TEXT NOT NULL REFERENCES participation (id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  paid_on TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES person (id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (from_participation <> to_participation)
) STRICT;
CREATE INDEX expense_payment_weekend ON expense_payment (weekend_id);
CREATE INDEX expense_payment_from ON expense_payment (from_participation);
CREATE INDEX expense_payment_to ON expense_payment (to_participation);

CREATE TABLE expense_category (
  weekend_id TEXT NOT NULL REFERENCES weekend (id),
  name TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES person (id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (weekend_id, name)
) STRICT;

-- Own change of an expense that another person overwrote (F10.5); gone when its person closes it.
CREATE TABLE expense_notice (
  id TEXT PRIMARY KEY,
  weekend_id TEXT NOT NULL REFERENCES weekend (id),
  person_id TEXT NOT NULL REFERENCES person (id),
  expense_id TEXT NOT NULL,
  title TEXT NOT NULL,
  by_person TEXT NOT NULL REFERENCES person (id),
  at TEXT NOT NULL
) STRICT;
CREATE INDEX expense_notice_person ON expense_notice (weekend_id, person_id);
