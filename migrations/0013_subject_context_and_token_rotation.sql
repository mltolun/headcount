-- Overlapping token rotation and bounded subject context snapshots for connected products.
-- A rotation keeps the previous token hash valid until previous_expires_at, so the product can switch
-- credentials without losing decisions it has not fetched yet. The new token hash stays in token_hash.

ALTER TABLE signal_sources ADD COLUMN previous_token_hash TEXT;
ALTER TABLE signal_sources ADD COLUMN previous_expires_at TEXT;
ALTER TABLE signal_sources ADD COLUMN last_seen_at TEXT;
ALTER TABLE signal_sources ADD COLUMN manifest_at TEXT;
ALTER TABLE signal_sources ADD COLUMN manifest_product TEXT;
ALTER TABLE signal_sources ADD COLUMN manifest_language TEXT;
CREATE INDEX idx_signal_sources_previous_token ON signal_sources(previous_token_hash);

-- What a connected product last pushed about one subject, bounded and redacted before storage.
-- It expires independently of retention and is removed by DELETE /api/connect/v1/subjects/{type}/{id}.
CREATE TABLE product_subject_context (
  source_id TEXT NOT NULL REFERENCES signal_sources(id) ON DELETE CASCADE,
  record TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (source_id, record)
);
CREATE INDEX idx_product_subject_context_expires ON product_subject_context(expires_at);
