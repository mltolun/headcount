-- One workspace per deployment: removes the tenant columns that 0002 added. The security columns, event log and
-- quarantine stay. The tables match 0001 again apart from those additions, so 0.2.0 code can run against them.
--
-- Only rows of the "default" tenant are copied. Nothing could create another tenant.

PRAGMA defer_foreign_keys = true;

CREATE TABLE departments_new (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  tagline TEXT NOT NULL,
  approval_label TEXT NOT NULL,
  gate_action TEXT,
  gate_description TEXT NOT NULL DEFAULT '',
  autonomy INTEGER NOT NULL DEFAULT 50 CHECK (autonomy BETWEEN 0 AND 100),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- Facts the owner writes down for the department's agents, such as help articles or a price list.
  notes TEXT NOT NULL DEFAULT ''
);
INSERT INTO departments_new (id, name, tagline, approval_label, gate_action, gate_description, autonomy, sort_order, notes, created_at, updated_at)
  SELECT id, name, tagline, approval_label, gate_action, gate_description, autonomy, sort_order, notes, created_at, updated_at FROM departments WHERE tenant_id = 'default';

CREATE TABLE agents_new (
  id TEXT PRIMARY KEY,
  department_id TEXT NOT NULL REFERENCES departments_new(id) ON DELETE CASCADE,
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
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
INSERT INTO agents_new (id, department_id, name, job, instructions, schedule_cron, schedule_tz, event_types, tools, enabled, next_run_at, last_run_at, sort_order, created_at, updated_at)
  SELECT id, department_id, name, job, instructions, schedule_cron, schedule_tz, event_types, tools, enabled, next_run_at, last_run_at, sort_order, created_at, updated_at FROM agents WHERE tenant_id = 'default';

CREATE TABLE runs_new (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents_new(id) ON DELETE CASCADE,
  department_id TEXT NOT NULL REFERENCES departments_new(id) ON DELETE CASCADE,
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
  -- A cancelled run has status 'failed' and is recognised by this.
  cancelled_at TEXT,
  security_classification TEXT,
  security_decision TEXT,
  security_risk_score REAL,
  correlation_id TEXT
);
INSERT INTO runs_new (id, agent_id, department_id, trigger, status, input, summary, output, gated_action, tokens_in, tokens_out, cost_usd, latency_ms, provider, model, scheduled_for, trigger_ref, evaluation_score, verdict, error, created_at, started_at, finished_at, attempts, dispatched_at, cancelled_at, security_classification, security_decision, security_risk_score, correlation_id)
  SELECT id, agent_id, department_id, trigger, status, input, summary, output, gated_action, tokens_in, tokens_out, cost_usd, latency_ms, provider, model, scheduled_for, trigger_ref, evaluation_score, verdict, error, created_at, started_at, finished_at, attempts, dispatched_at, cancelled_at, security_classification, security_decision, security_risk_score, correlation_id FROM runs WHERE tenant_id = 'default';

CREATE TABLE approvals_new (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL UNIQUE REFERENCES runs_new(id) ON DELETE CASCADE,
  department_id TEXT NOT NULL REFERENCES departments_new(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL REFERENCES agents_new(id) ON DELETE CASCADE,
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
  -- Unknown when neither the input nor the model named it clearly.
  currency TEXT
);
INSERT INTO approvals_new (id, run_id, department_id, agent_id, kind, title, description, action_type, amount_cents, status, decision_note, decided_by, created_at, decided_at, delivery_status, delivery_attempts, delivery_next_at, delivery_error, currency)
  SELECT id, run_id, department_id, agent_id, kind, title, description, action_type, amount_cents, status, decision_note, decided_by, created_at, decided_at, delivery_status, delivery_attempts, delivery_next_at, delivery_error, currency FROM approvals WHERE tenant_id = 'default';

CREATE TABLE artifacts_new (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs_new(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL,
  department_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'note',
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  meta TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
INSERT INTO artifacts_new (id, run_id, agent_id, department_id, kind, title, body, meta, created_at)
  SELECT id, run_id, agent_id, department_id, kind, title, body, meta, created_at FROM artifacts WHERE tenant_id = 'default';

CREATE TABLE evaluations_new (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL UNIQUE REFERENCES runs_new(id) ON DELETE CASCADE,
  department_id TEXT NOT NULL REFERENCES departments_new(id) ON DELETE CASCADE,
  score INTEGER CHECK (score IS NULL OR score BETWEEN 1 AND 5),
  verdict TEXT CHECK (verdict IS NULL OR verdict IN ('good', 'needs_work', 'bad')),
  note TEXT,
  source TEXT NOT NULL DEFAULT 'owner' CHECK (source IN ('owner', 'decision', 'seed')),
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
INSERT INTO evaluations_new (id, run_id, department_id, score, verdict, note, source, created_by, created_at, updated_at)
  SELECT id, run_id, department_id, score, verdict, note, source, created_by, created_at, updated_at FROM evaluations WHERE tenant_id = 'default';

CREATE TABLE signals_new (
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
  correlation_id TEXT
);
INSERT INTO signals_new (id, type, source, subject, title, body, payload, status, created_at, idempotency_key, security_classification, security_decision, security_risk_score, correlation_id)
  SELECT id, type, source, subject, title, body, payload, status, created_at, idempotency_key, security_classification, security_decision, security_risk_score, correlation_id FROM signals WHERE tenant_id = 'default';

CREATE TABLE audit_log_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL DEFAULT 'system',
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
INSERT INTO audit_log_new (id, actor, action, entity_type, entity_id, detail, created_at)
  SELECT id, actor, action, entity_type, entity_id, detail, created_at FROM audit_log WHERE tenant_id = 'default';

CREATE TABLE signal_sources_new (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  token_hash TEXT NOT NULL UNIQUE,
  mask INTEGER NOT NULL DEFAULT 1 CHECK (mask IN (0, 1)),
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
INSERT INTO signal_sources_new (id, name, token_hash, mask, created_at, last_used_at)
  SELECT id, name, token_hash, mask, created_at, last_used_at FROM signal_sources WHERE tenant_id = 'default';

CREATE TABLE settings_new (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
INSERT INTO settings_new (key, value, updated_at)
  SELECT key, value, updated_at FROM settings WHERE tenant_id = 'default';

CREATE TABLE owner_auth_new (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  salt TEXT NOT NULL,
  hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
INSERT INTO owner_auth_new (id, salt, hash, created_at)
  SELECT id, salt, hash, created_at FROM owner_auth WHERE tenant_id = 'default';

CREATE TABLE login_attempts_new (
  ip TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at TEXT NOT NULL
);
INSERT INTO login_attempts_new (ip, count, reset_at)
  SELECT ip, count, reset_at FROM login_attempts WHERE tenant_id = 'default';

CREATE TABLE security_events_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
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
INSERT INTO security_events_new (id, correlation_id, event_type, stage, source, classification, decision, risk_score, reasons, transformations, content_hash, metadata, created_at)
  SELECT id, correlation_id, event_type, stage, source, classification, decision, risk_score, reasons, transformations, content_hash, metadata, created_at FROM security_events WHERE tenant_id = 'default';

CREATE TABLE security_quarantine_new (
  id TEXT PRIMARY KEY,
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
INSERT INTO security_quarantine_new (id, correlation_id, source, content_kind, classification, risk_score, content, metadata, status, created_at)
  SELECT id, correlation_id, source, content_kind, classification, risk_score, content, metadata, status, created_at FROM security_quarantine WHERE tenant_id = 'default';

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
DROP TABLE security_events;
DROP TABLE security_quarantine;
DROP TABLE tenants;

-- Rename, parents before children so foreign-key references follow.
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
ALTER TABLE security_events_new RENAME TO security_events;
ALTER TABLE security_quarantine_new RENAME TO security_quarantine;

CREATE INDEX IF NOT EXISTS idx_agents_department ON agents(department_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_agents_due ON agents(enabled, next_run_at);
CREATE INDEX IF NOT EXISTS idx_runs_department_created ON runs(department_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_runs_agent_created ON runs(agent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_runs_status ON runs(status);
CREATE INDEX IF NOT EXISTS idx_runs_created ON runs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_runs_trigger_ref ON runs(trigger_ref);
CREATE INDEX IF NOT EXISTS idx_approvals_status_created ON approvals(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_approvals_department ON approvals(department_id, status);
CREATE INDEX IF NOT EXISTS idx_approvals_delivery ON approvals(delivery_status, delivery_next_at);
CREATE INDEX IF NOT EXISTS idx_artifacts_run ON artifacts(run_id);
CREATE INDEX IF NOT EXISTS idx_evaluations_department ON evaluations(department_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_signals_type_created ON signals(type, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_signals_idempotency ON signals(idempotency_key);
CREATE INDEX IF NOT EXISTS idx_signals_created ON signals(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_created ON security_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_type ON security_events(event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_quarantine_created ON security_quarantine(created_at DESC);
