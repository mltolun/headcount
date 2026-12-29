-- Close every loop: a connected product hears a terminal outcome even when a run fails or is cancelled, and can link
-- owners back to the record.

-- These approvals still have status 'rejected' for the console, with an explicit product_outcome so the product
-- receives 'failed' or 'cancelled' instead of an owner rejection.
ALTER TABLE approvals ADD COLUMN product_outcome TEXT CHECK (product_outcome IS NULL OR product_outcome IN ('failed', 'cancelled'));

-- Former signed decision notice, now unused. The columns stay so that rolling back the code still works.
-- Polling `GET /decisions` is the only way a product learns a decision.
ALTER TABLE approvals ADD COLUMN product_notify_status TEXT CHECK (product_notify_status IS NULL OR product_notify_status IN ('pending', 'delivered', 'failed'));
ALTER TABLE approvals ADD COLUMN product_notify_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE approvals ADD COLUMN product_notify_next_at TEXT;
ALTER TABLE approvals ADD COLUMN product_notify_error TEXT;

-- The record's own address from the event, so the owner can open it next to the decision.
ALTER TABLE signals ADD COLUMN record_url TEXT;
ALTER TABLE proposals ADD COLUMN record_url TEXT;

-- A product registers its notice endpoint and signing secret with its manifest.
ALTER TABLE signal_sources ADD COLUMN notify_url TEXT;
ALTER TABLE signal_sources ADD COLUMN notify_secret TEXT;
