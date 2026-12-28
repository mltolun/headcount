-- Limits, idempotent signals, action delivery, durable login throttling, and a blank default workspace.

-- SQLite cannot extend the status CHECK without rebuilding runs, which would cascade-delete its children.
-- A cancelled run therefore keeps status 'failed' and is recognised by cancelled_at.
ALTER TABLE runs ADD COLUMN cancelled_at TEXT;
UPDATE runs SET cancelled_at = finished_at, error = NULL WHERE status = 'failed' AND error = 'Cancelled by the owner.';

ALTER TABLE signals ADD COLUMN idempotency_key TEXT;
CREATE UNIQUE INDEX idx_signals_idempotency ON signals(idempotency_key);
CREATE INDEX idx_signals_created ON signals(created_at DESC);

CREATE INDEX idx_runs_trigger_ref ON runs(trigger_ref);

ALTER TABLE approvals ADD COLUMN delivery_status TEXT CHECK (delivery_status IS NULL OR delivery_status IN ('pending', 'delivered', 'failed'));
ALTER TABLE approvals ADD COLUMN delivery_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE approvals ADD COLUMN delivery_next_at TEXT;
ALTER TABLE approvals ADD COLUMN delivery_error TEXT;
CREATE INDEX idx_approvals_delivery ON approvals(delivery_status, delivery_next_at);

CREATE TABLE login_attempts (
  ip TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at TEXT NOT NULL
);

-- 0002 names the workspace after the demo company. Only databases that hold demo history keep that name.
UPDATE settings SET value = 'My Company' WHERE key = 'org_name' AND value = 'Fieldnote' AND NOT EXISTS (SELECT 1 FROM runs);
UPDATE settings SET value = 'Owner' WHERE key = 'owner_name' AND value = 'Alex' AND NOT EXISTS (SELECT 1 FROM runs);
UPDATE settings SET value = '0' WHERE key = 'demo_mode' AND NOT EXISTS (SELECT 1 FROM runs);

-- Cloudflare retired the original default model in May 2026.
UPDATE settings SET value = '@cf/openai/gpt-oss-120b' WHERE key = 'model' AND value = '@cf/meta/llama-3.1-8b-instruct';

-- Plainer descriptions. These are fixed text, so there are no owner edits to keep.
UPDATE departments SET tagline = 'Answers customers and finds what keeps going wrong.' WHERE id = 'support';
UPDATE departments SET tagline = 'Turns customer questions into posts, images, and clips.', gate_description = 'Posts, images, and clips wait until you approve them.' WHERE id = 'content';
UPDATE departments SET tagline = 'Finds possible customers and writes to them.', gate_description = 'New offers, discounts, and prices wait for you.' WHERE id = 'sales';
UPDATE departments SET tagline = 'Watches competitors, reviews, and customer requests.', approval_label = 'Nothing, it only reads', gate_description = 'It only reads, so nothing needs approval. Some runs get a spot check.' WHERE id = 'research';
UPDATE departments SET tagline = 'Prepares invoices, sorts charges, and reports the numbers.', gate_description = 'Invoices and payments are prepared, then wait for you.' WHERE id = 'finance';
