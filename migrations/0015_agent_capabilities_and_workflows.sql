-- Read-only agent capabilities, knowledge and data tables, approval edits, handoffs, outcomes,
-- and the Connect read-only lookup contract.

-- Per-agent read-only capabilities. Built-in roles get useful defaults; the owner can change them.
ALTER TABLE agents ADD COLUMN capabilities TEXT NOT NULL DEFAULT '[]';
UPDATE agents SET capabilities = '["knowledge.search"]' WHERE id = 'support-reply';
UPDATE agents SET capabilities = '["knowledge.search","web.search"]' WHERE id IN ('content-idea', 'content-draft');
UPDATE agents SET capabilities = '["knowledge.search"]' WHERE id = 'sales-first-touch';
UPDATE agents SET capabilities = '["web.search","knowledge.search","data.query"]' WHERE id = 'research-brief';
UPDATE agents SET capabilities = '["knowledge.search","data.query"]' WHERE id IN ('finance-invoices', 'finance-charges');

-- Company knowledge. Documents are split into searchable chunks; ownership is company-wide or one department.
CREATE TABLE knowledge_documents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  department_id TEXT REFERENCES departments(id) ON DELETE CASCADE,
  chunk_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_knowledge_documents_department ON knowledge_documents(department_id, updated_at DESC);

CREATE TABLE knowledge_chunks (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  body TEXT NOT NULL
);
CREATE INDEX idx_knowledge_chunks_document ON knowledge_chunks(document_id, chunk_index);

-- Small imported tables for read-only queries. Rows are kept as JSON; filters run in the Worker.
CREATE TABLE data_tables (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  department_id TEXT REFERENCES departments(id) ON DELETE CASCADE,
  columns TEXT NOT NULL,
  rows TEXT NOT NULL,
  row_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_data_tables_name ON data_tables(lower(name));

-- The owner's edits to a draft before approving. Used for the audit trail and feedback learning.
CREATE TABLE approval_edits (
  id TEXT PRIMARY KEY,
  approval_id TEXT NOT NULL REFERENCES approvals(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL,
  department_id TEXT NOT NULL,
  artifact_id TEXT NOT NULL,
  before_body TEXT NOT NULL,
  after_body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_approval_edits_run ON approval_edits(run_id);

-- When a run finishes (or is approved), start another agent with a bounded summary of its work.
CREATE TABLE agent_handoffs (
  id TEXT PRIMARY KEY,
  from_agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  to_agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  UNIQUE (from_agent_id, to_agent_id)
);
CREATE INDEX idx_agent_handoffs_from ON agent_handoffs(from_agent_id);

-- What happened after an approval: executed, failed, rejected, or still waiting for the connected app.
CREATE TABLE run_outcomes (
  run_id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
  approval_id TEXT REFERENCES approvals(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'executed', 'failed', 'rejected')),
  edited INTEGER NOT NULL DEFAULT 0 CHECK (edited IN (0, 1)),
  detail TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_run_outcomes_status ON run_outcomes(status, updated_at DESC);

-- A product can declare an HTTPS lookup URL; Headcount signs a bounded read-only request for a subject.
ALTER TABLE signal_sources ADD COLUMN lookup_url TEXT;
ALTER TABLE signal_sources ADD COLUMN lookup_secret TEXT;
