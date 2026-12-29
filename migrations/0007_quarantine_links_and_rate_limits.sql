-- Link quarantined content to its connected-product record so erasure can remove it,
-- and add the fixed-window counter used to rate-limit connected-product API calls.

ALTER TABLE security_quarantine ADD COLUMN source_id TEXT;
ALTER TABLE security_quarantine ADD COLUMN record TEXT;
CREATE INDEX IF NOT EXISTS idx_security_quarantine_record ON security_quarantine(source_id, record);

CREATE TABLE IF NOT EXISTS request_limits (
  scope TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at TEXT NOT NULL
);
