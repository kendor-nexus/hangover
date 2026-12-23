-- Files of the app under files/<sha256> in the data folder (docs/03-arch.md, Datenmodell), first
-- the pictures of destinations (#6). The checksum is the key, so the same content is kept once.

CREATE TABLE file (
  sha256 TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  size INTEGER NOT NULL CHECK (size >= 0),
  created_at TEXT NOT NULL
) STRICT;
