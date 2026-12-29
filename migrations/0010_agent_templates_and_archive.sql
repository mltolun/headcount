-- Custom agents can start from a shared template, and removing one archives it instead of
-- leaving it in the built-in catalogue.
ALTER TABLE agents ADD COLUMN template_id TEXT;
ALTER TABLE agents ADD COLUMN template_version INTEGER;
ALTER TABLE agents ADD COLUMN archived_at TEXT;
