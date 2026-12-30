-- Server-side session registry so the owner can revoke a single session or every session.
-- A token carries a random session id; the row must exist, be unrevoked, and be unexpired.

CREATE TABLE IF NOT EXISTS owner_sessions (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT,
  revoked_at TEXT,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS idx_owner_sessions_expires ON owner_sessions(expires_at);

-- Expression indexes for the signal lookups run by live agents and per-source limits.
CREATE INDEX IF NOT EXISTS idx_signals_kind_created ON signals(COALESCE(kind, type), created_at DESC);
CREATE INDEX IF NOT EXISTS idx_signals_scope_created ON signals(COALESCE(source_id, source), created_at DESC);
