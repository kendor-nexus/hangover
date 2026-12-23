-- Module Fotos (#10, F8): the original of a photo and the two previews the device made, each a
-- file under its checksum. Deleting a photo leaves its files for the clean-up of orphans (N9).

CREATE TABLE photo (
  id TEXT PRIMARY KEY,
  weekend_id TEXT NOT NULL REFERENCES weekend (id),
  created_by TEXT NOT NULL REFERENCES person (id),
  name TEXT NOT NULL,
  width INTEGER NOT NULL CHECK (width > 0),
  height INTEGER NOT NULL CHECK (height > 0),
  original_sha256 TEXT NOT NULL REFERENCES file (sha256),
  thumb_sha256 TEXT NOT NULL REFERENCES file (sha256),
  preview_sha256 TEXT NOT NULL REFERENCES file (sha256),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX photo_weekend ON photo (weekend_id, created_at DESC, id DESC);
