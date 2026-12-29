-- Background feedback reviews and the guidance updates they propose.
-- One open review per agent: queued/running is a job, pending is a suggestion waiting for the owner.
CREATE TABLE IF NOT EXISTS agent_feedback_reviews (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'pending', 'no_change', 'applied', 'dismissed', 'failed')),
  previous_instructions TEXT NOT NULL DEFAULT '',
  proposed_instructions TEXT,
  summary TEXT,
  feedback_snapshot TEXT NOT NULL DEFAULT '[]',
  feedback_count INTEGER NOT NULL DEFAULT 0,
  first_feedback_at TEXT,
  last_feedback_at TEXT,
  provider TEXT,
  model TEXT,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  decided_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_feedback_reviews_agent ON agent_feedback_reviews(agent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feedback_reviews_status ON agent_feedback_reviews(status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_feedback_reviews_open ON agent_feedback_reviews(agent_id)
  WHERE status IN ('queued', 'running', 'pending');

-- Which version of each evaluation a background review has already read. An edited rating gets a new fingerprint.
CREATE TABLE IF NOT EXISTS agent_feedback_seen (
  evaluation_id TEXT PRIMARY KEY REFERENCES evaluations(id) ON DELETE CASCADE,
  fingerprint TEXT NOT NULL,
  review_id TEXT,
  processed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_feedback_seen_review ON agent_feedback_seen(review_id);
