-- Track execution attempts and dispatch time so interrupted runs can be recovered.

ALTER TABLE runs ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN dispatched_at TEXT;

-- Close runs left without an approval by earlier non-atomic writes; the owner can re-run them.
UPDATE runs
SET status = 'failed', error = 'This run was interrupted before its approval was saved. Run it again.'
WHERE status = 'waiting_approval' AND NOT EXISTS (SELECT 1 FROM approvals WHERE approvals.run_id = runs.id);
