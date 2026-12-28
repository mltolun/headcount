-- Security layer: tenant isolation, security audit events, and quarantine.
--
-- Every tenant-scoped table gains a tenant_id column. The existing single-owner deployment becomes the
-- "default" tenant so existing data keeps working without changes. All primary and unique keys that
-- were global become tenant-scoped, so two tenants can each have the same logical agents and settings.
--
-- Tables are rebuilt into *_new tables that reference each other, then the old tables are dropped and
-- the new ones renamed. This preserves every existing row and all foreign-key cascades.

PRAGMA defer_foreign_keys = true;

CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT OR IGNORE INTO tenants (id, name, status) VALUES ('default', 'Default workspace', 'active');

CREATE TABLE settings_new (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (tenant_id, key)
);
INSERT INTO settings_new (tenant_id, key, value, updated_at)
  SELECT 'default', key, value, updated_at FROM settings;

CREATE TABLE owner_auth_new (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id INTEGER NOT NULL CHECK (id = 1),
  salt TEXT NOT NULL,
  hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
INSERT INTO owner_auth_new (tenant_id, id, salt, hash, created_at)
  SELECT 'default', id, salt, hash, created_at FROM owner_auth;

CREATE TABLE login_attempts_new (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  ip TEXT NOT NULL,
  count INTEGER NOT NULL,
  reset_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, ip)
);
INSERT INTO login_attempts_new (tenant_id, ip, count, reset_at)
  SELECT 'default', ip, count, reset_at FROM login_attempts;

CREATE TABLE departments_new (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  tagline TEXT NOT NULL,
  approval_label TEXT NOT NULL,
  gate_action TEXT,
  gate_description TEXT NOT NULL DEFAULT '',
  autonomy INTEGER NOT NULL DEFAULT 50 CHECK (autonomy BETWEEN 0 AND 100),
  sort_order INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (tenant_id, id)
);
INSERT INTO departments_new (tenant_id, id, name, tagline, approval_label, gate_action, gate_description,
  autonomy, sort_order, notes, created_at, updated_at)
  SELECT 'default', id, name, tagline, approval_label, gate_action, gate_description,
    autonomy, sort_order, notes, created_at, updated_at FROM departments;

CREATE TABLE agents_new (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  department_id TEXT NOT NULL,
  name TEXT NOT NULL,
  job TEXT NOT NULL,
  instructions TEXT NOT NULL DEFAULT '',
  schedule_cron TEXT,
  schedule_tz TEXT NOT NULL DEFAULT 'UTC',
  event_types TEXT NOT NULL DEFAULT '[]',
  tools TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  next_run_at TEXT,
  last_run_at TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, department_id) REFERENCES departments_new(tenant_id, id) ON DELETE CASCADE
);
INSERT INTO agents_new (tenant_id, id, department_id, name, job, instructions, schedule_cron, schedule_tz,
  event_types, tools, enabled, next_run_at, last_run_at, sort_order, created_at, updated_at)
  SELECT 'default', id, department_id, name, job, instructions, schedule_cron, schedule_tz,
    event_types, tools, enabled, next_run_at, last_run_at, sort_order, created_at, updated_at FROM agents;

CREATE TABLE runs_new (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  department_id TEXT NOT NULL,
  trigger TEXT NOT NULL CHECK (trigger IN ('manual', 'schedule', 'event', 'seed')),
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'waiting_approval', 'completed', 'rejected', 'failed')),
  input TEXT,
  summary TEXT,
  output TEXT,
  gated_action TEXT,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  latency_ms INTEGER,
  provider TEXT,
  model TEXT,
  scheduled_for TEXT,
  trigger_ref TEXT,
  evaluation_score INTEGER CHECK (evaluation_score IS NULL OR evaluation_score BETWEEN 1 AND 5),
  verdict TEXT CHECK (verdict IS NULL OR verdict IN ('good', 'needs_work', 'bad')),
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  started_at TEXT,
  finished_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  dispatched_at TEXT,
  cancelled_at TEXT,
  security_classification TEXT,
  security_decision TEXT,
  security_risk_score REAL,
  correlation_id TEXT,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, agent_id) REFERENCES agents_new(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, department_id) REFERENCES departments_new(tenant_id, id) ON DELETE CASCADE
);
INSERT INTO runs_new (tenant_id, id, agent_id, department_id, trigger, status, input, summary, output,
  gated_action, tokens_in, tokens_out, cost_usd, latency_ms, provider, model, scheduled_for, trigger_ref,
  evaluation_score, verdict, error, created_at, started_at, finished_at, attempts, dispatched_at, cancelled_at)
  SELECT 'default', id, agent_id, department_id, trigger, status, input, summary, output,
    gated_action, tokens_in, tokens_out, cost_usd, latency_ms, provider, model, scheduled_for, trigger_ref,
    evaluation_score, verdict, error, created_at, started_at, finished_at, attempts, dispatched_at, cancelled_at
  FROM runs;

CREATE TABLE approvals_new (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  department_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('gate', 'spot_check')),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  action_type TEXT NOT NULL DEFAULT 'review',
  amount_cents INTEGER,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decision_note TEXT,
  decided_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  decided_at TEXT,
  delivery_status TEXT CHECK (delivery_status IS NULL OR delivery_status IN ('pending', 'delivered', 'failed')),
  delivery_attempts INTEGER NOT NULL DEFAULT 0,
  delivery_next_at TEXT,
  delivery_error TEXT,
  currency TEXT,
  UNIQUE (tenant_id, run_id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs_new(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, department_id) REFERENCES departments_new(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, agent_id) REFERENCES agents_new(tenant_id, id) ON DELETE CASCADE
);
INSERT INTO approvals_new (tenant_id, id, run_id, department_id, agent_id, kind, title, description, action_type,
  amount_cents, status, decision_note, decided_by, created_at, decided_at, delivery_status, delivery_attempts,
  delivery_next_at, delivery_error, currency)
  SELECT 'default', id, run_id, department_id, agent_id, kind, title, description, action_type,
    amount_cents, status, decision_note, decided_by, created_at, decided_at, delivery_status, delivery_attempts,
    delivery_next_at, delivery_error, currency
  FROM approvals;

CREATE TABLE artifacts_new (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  department_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'note',
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  meta TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs_new(tenant_id, id) ON DELETE CASCADE
);
INSERT INTO artifacts_new (tenant_id, id, run_id, agent_id, department_id, kind, title, body, meta, created_at)
  SELECT 'default', id, run_id, agent_id, department_id, kind, title, body, meta, created_at FROM artifacts;

CREATE TABLE evaluations_new (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  department_id TEXT NOT NULL,
  score INTEGER CHECK (score IS NULL OR score BETWEEN 1 AND 5),
  verdict TEXT CHECK (verdict IS NULL OR verdict IN ('good', 'needs_work', 'bad')),
  note TEXT,
  source TEXT NOT NULL DEFAULT 'owner' CHECK (source IN ('owner', 'decision', 'seed')),
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (tenant_id, run_id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES runs_new(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, department_id) REFERENCES departments_new(tenant_id, id) ON DELETE CASCADE
);
INSERT INTO evaluations_new (tenant_id, id, run_id, department_id, score, verdict, note, source,
  created_by, created_at, updated_at)
  SELECT 'default', id, run_id, department_id, score, verdict, note, source,
    created_by, created_at, updated_at FROM evaluations;

CREATE TABLE signals_new (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'api',
  subject TEXT,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'new',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  idempotency_key TEXT,
  security_classification TEXT,
  security_decision TEXT,
  security_risk_score REAL,
  correlation_id TEXT,
  UNIQUE (tenant_id, idempotency_key)
);
INSERT INTO signals_new (tenant_id, id, type, source, subject, title, body, payload, status, created_at,
  idempotency_key)
  SELECT 'default', id, type, source, subject, title, body, payload, status, created_at, idempotency_key
  FROM signals;

CREATE TABLE audit_log_new (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL DEFAULT 'system',
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
INSERT INTO audit_log_new (tenant_id, id, actor, action, entity_type, entity_id, detail, created_at)
  SELECT 'default', id, actor, action, entity_type, entity_id, detail, created_at FROM audit_log;

CREATE TABLE signal_sources_new (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE,
  token_hash TEXT NOT NULL UNIQUE,
  mask INTEGER NOT NULL DEFAULT 1 CHECK (mask IN (0, 1)),
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  UNIQUE (tenant_id, name)
);
INSERT INTO signal_sources_new (tenant_id, id, name, token_hash, mask, created_at, last_used_at)
  SELECT 'default', id, name, token_hash, mask, created_at, last_used_at FROM signal_sources;

-- Drop old tables, children before parents.
DROP TABLE artifacts;
DROP TABLE evaluations;
DROP TABLE approvals;
DROP TABLE runs;
DROP TABLE agents;
DROP TABLE departments;
DROP TABLE signals;
DROP TABLE audit_log;
DROP TABLE signal_sources;
DROP TABLE settings;
DROP TABLE owner_auth;
DROP TABLE login_attempts;

-- Rename new tables, parents before children so foreign-key references follow.
ALTER TABLE departments_new RENAME TO departments;
ALTER TABLE agents_new RENAME TO agents;
ALTER TABLE runs_new RENAME TO runs;
ALTER TABLE approvals_new RENAME TO approvals;
ALTER TABLE artifacts_new RENAME TO artifacts;
ALTER TABLE evaluations_new RENAME TO evaluations;
ALTER TABLE signals_new RENAME TO signals;
ALTER TABLE audit_log_new RENAME TO audit_log;
ALTER TABLE signal_sources_new RENAME TO signal_sources;
ALTER TABLE settings_new RENAME TO settings;
ALTER TABLE owner_auth_new RENAME TO owner_auth;
ALTER TABLE login_attempts_new RENAME TO login_attempts;

CREATE INDEX IF NOT EXISTS idx_agents_department ON agents(tenant_id, department_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_agents_due ON agents(tenant_id, enabled, next_run_at);
CREATE INDEX IF NOT EXISTS idx_runs_department_created ON runs(tenant_id, department_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_runs_agent_created ON runs(tenant_id, agent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_runs_status ON runs(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_runs_created ON runs(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_runs_trigger_ref ON runs(tenant_id, trigger_ref);
CREATE INDEX IF NOT EXISTS idx_approvals_status_created ON approvals(tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_approvals_department ON approvals(tenant_id, department_id, status);
CREATE INDEX IF NOT EXISTS idx_approvals_delivery ON approvals(tenant_id, delivery_status, delivery_next_at);
CREATE INDEX IF NOT EXISTS idx_artifacts_run ON artifacts(tenant_id, run_id);
CREATE INDEX IF NOT EXISTS idx_evaluations_department ON evaluations(tenant_id, department_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_signals_type_created ON signals(tenant_id, type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_signals_created ON signals(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(tenant_id, created_at DESC);

-- Security audit trail. Never store raw confidential content here: hashes and metadata only.
CREATE TABLE IF NOT EXISTS security_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  correlation_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  stage TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  classification TEXT NOT NULL,
  decision TEXT NOT NULL,
  risk_score REAL NOT NULL DEFAULT 0,
  reasons TEXT NOT NULL DEFAULT '[]',
  transformations TEXT NOT NULL DEFAULT '[]',
  content_hash TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_security_events_tenant_created ON security_events(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_type ON security_events(tenant_id, event_type, created_at DESC);

-- Quarantined content for human review. Secrets are redacted before storage.
CREATE TABLE IF NOT EXISTS security_quarantine (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  correlation_id TEXT NOT NULL,
  source TEXT NOT NULL,
  content_kind TEXT NOT NULL,
  classification TEXT NOT NULL,
  risk_score REAL NOT NULL DEFAULT 0,
  content TEXT NOT NULL DEFAULT '',
  metadata TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review', 'approved', 'discarded')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_security_quarantine_tenant_created
  ON security_quarantine(tenant_id, created_at DESC);
