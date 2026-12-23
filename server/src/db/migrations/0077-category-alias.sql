-- Former names of the categories of the list (F7.22). An expense that still arrives with a former
-- name, from an order made before the renaming, gets the current one.
CREATE TABLE category_alias (
  name TEXT PRIMARY KEY COLLATE NOCASE,
  category_id TEXT NOT NULL REFERENCES category (id) ON DELETE CASCADE
) STRICT;
