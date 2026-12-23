-- Categories of expenses for all weekends, kept by the administrator (F7.22). The names stay the
-- value of expense.category; renaming rewrites them. «hidden» only takes a category out of the
-- choice for new expenses. The five defaults were fixed in the code before.
CREATE TABLE category (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  position INTEGER NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1))
) STRICT;

INSERT INTO category (id, name, position) VALUES
  ('default-1', 'Fortbewegung', 1),
  ('default-2', 'Lebensmittel', 2),
  ('default-3', 'Restaurants', 3),
  ('default-4', 'Unterhaltung', 4),
  ('default-5', 'Unterkunft', 5);
