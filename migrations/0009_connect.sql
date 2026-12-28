-- One token per connected tool, so that one can be cut off without changing the others. Only a hash is stored.
CREATE TABLE IF NOT EXISTS signal_sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  token_hash TEXT NOT NULL UNIQUE,
  mask INTEGER NOT NULL DEFAULT 1 CHECK (mask IN (0, 1)),
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
