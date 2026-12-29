-- Configuration-defined agents and connected-tool cases.
-- A custom agent stores its own profile (role, never, approval mode, recent signals it reads), while the built-in
-- seven keep using the fixed profiles in src/shared/agents.ts. A connected tool can also have events and operations
-- configured by the owner on Connect, without waiting for the product to send a manifest.

ALTER TABLE agents ADD COLUMN custom INTEGER NOT NULL DEFAULT 0 CHECK (custom IN (0, 1));
ALTER TABLE agents ADD COLUMN role TEXT NOT NULL DEFAULT '';
ALTER TABLE agents ADD COLUMN never TEXT NOT NULL DEFAULT '';
ALTER TABLE agents ADD COLUMN gate_mode TEXT CHECK (gate_mode IS NULL OR gate_mode IN ('always', 'screened', 'advisory'));
ALTER TABLE agents ADD COLUMN reads TEXT NOT NULL DEFAULT '[]';
ALTER TABLE agents ADD COLUMN week INTEGER NOT NULL DEFAULT 0 CHECK (week IN (0, 1));

-- Owner-configured events and operations survive a later manifest update.
ALTER TABLE product_events ADD COLUMN origin TEXT NOT NULL DEFAULT 'manifest' CHECK (origin IN ('manifest', 'owner'));
ALTER TABLE product_operations ADD COLUMN origin TEXT NOT NULL DEFAULT 'manifest' CHECK (origin IN ('manifest', 'owner'));
