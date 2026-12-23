-- Keys for AI access to API and MCP (#11, F11.3, F11.4). Only the SHA-256 of the secret is
-- stored; deleting a key removes its row, so the next request with it is refused.

CREATE TABLE api_key (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES person (id),
  name TEXT NOT NULL,
  access TEXT NOT NULL CHECK (access IN ('read', 'write')),
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_used_at TEXT
) STRICT;
CREATE INDEX api_key_person ON api_key (person_id);
