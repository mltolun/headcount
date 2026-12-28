-- Headcount database (Cloudflare D1 / SQLite): tables, then the starting departments, agents, and settings.

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS departments (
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

CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_agents_department ON agents(department_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_agents_due ON agents(enabled, next_run_at);

CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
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
  cancelled_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_runs_department_created ON runs(department_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_runs_agent_created ON runs(agent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_runs_status ON runs(status);
CREATE INDEX IF NOT EXISTS idx_runs_created ON runs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_runs_trigger_ref ON runs(trigger_ref);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL UNIQUE REFERENCES runs(id) ON DELETE CASCADE,
  department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_approvals_status_created ON approvals(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_approvals_department ON approvals(department_id, status);
CREATE INDEX IF NOT EXISTS idx_approvals_delivery ON approvals(delivery_status, delivery_next_at);

CREATE TABLE IF NOT EXISTS artifacts (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL,
  department_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'note',
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  meta TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_artifacts_run ON artifacts(run_id);

CREATE TABLE IF NOT EXISTS evaluations (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL UNIQUE REFERENCES runs(id) ON DELETE CASCADE,
  department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  score INTEGER CHECK (score IS NULL OR score BETWEEN 1 AND 5),
  verdict TEXT CHECK (verdict IS NULL OR verdict IN ('good', 'needs_work', 'bad')),
  note TEXT,
  source TEXT NOT NULL DEFAULT 'owner' CHECK (source IN ('owner', 'decision', 'seed')),
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_evaluations_department ON evaluations(department_id, created_at DESC);

CREATE TABLE IF NOT EXISTS signals (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'api',
  subject TEXT,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'new',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  idempotency_key TEXT
);

CREATE INDEX IF NOT EXISTS idx_signals_type_created ON signals(type, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_signals_idempotency ON signals(idempotency_key);
CREATE INDEX IF NOT EXISTS idx_signals_created ON signals(created_at DESC);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL DEFAULT 'system',
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at DESC);

CREATE TABLE IF NOT EXISTS login_attempts (
  ip TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at TEXT NOT NULL
);

-- The passcode the owner creates in the browser. Only a keyed hash is stored.
CREATE TABLE IF NOT EXISTS owner_auth (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  salt TEXT NOT NULL,
  hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- One token per connected tool, so that one can be cut off without changing the others. Only a hash is stored.
CREATE TABLE IF NOT EXISTS signal_sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  token_hash TEXT NOT NULL UNIQUE,
  mask INTEGER NOT NULL DEFAULT 1 CHECK (mask IN (0, 1)),
  created_at TEXT NOT NULL,
  last_used_at TEXT
);

-- Five departments. `gate_action` is what always needs the owner; Research only reads.
INSERT INTO departments (id, name, tagline, approval_label, gate_action, gate_description, autonomy, sort_order) VALUES ('support', 'Support', 'Answers customers and finds what keeps going wrong.', 'Refunds', 'refund', 'Any refund, credit, or billing adjustment waits for you.', 80, 1);
INSERT INTO departments (id, name, tagline, approval_label, gate_action, gate_description, autonomy, sort_order) VALUES ('content', 'Content', 'Turns customer questions into posts, images, and clips.', 'Anything that gets posted', 'publish', 'Posts, images, and clips wait until you approve them.', 60, 2);
INSERT INTO departments (id, name, tagline, approval_label, gate_action, gate_description, autonomy, sort_order) VALUES ('sales', 'Sales', 'Finds possible customers and writes to them.', 'New offers and prices', 'offer', 'New offers, discounts, and prices wait for you.', 40, 3);
INSERT INTO departments (id, name, tagline, approval_label, gate_action, gate_description, autonomy, sort_order) VALUES ('research', 'Research', 'Watches competitors, reviews, and customer requests.', 'Nothing, it only reads', NULL, 'It only reads, so nothing needs approval. Some runs get a spot check.', 95, 4);
INSERT INTO departments (id, name, tagline, approval_label, gate_action, gate_description, autonomy, sort_order) VALUES ('finance', 'Finance', 'Prepares invoices, sorts charges, and reports the numbers.', 'Anything that moves money', 'money', 'Invoices and payments are prepared, then wait for you.', 15, 5);

-- Twenty agents. Jobs that need data nothing supplies start without a schedule.
INSERT INTO agents (id, department_id, name, job, instructions, schedule_cron, schedule_tz, event_types, tools, sort_order) VALUES ('support-reply', 'support', 'First responder', 'drafts a reply to each new ticket', 'Draft a warm, direct reply to each new ticket. Resolve what you can from the help center. If the customer asks for money back, prepare the refund request instead of promising it.', NULL, 'UTC', '["ticket.created"]', '["help_center.search","ticket.reply","refund.request"]', 1);
INSERT INTO agents (id, department_id, name, job, instructions, schedule_cron, schedule_tz, event_types, tools, sort_order) VALUES ('support-tag', 'support', 'Tagger', 'tags each ticket by what caused it', 'Read each new ticket and apply one root-cause tag plus up to two secondary tags. Prefer specific causes over vague labels. Flag possible bugs for the weekly failure report.', NULL, 'UTC', '["ticket.created"]', '["ticket.tag"]', 2);
INSERT INTO agents (id, department_id, name, job, instructions, schedule_cron, schedule_tz, event_types, tools, sort_order) VALUES ('support-docs', 'support', 'Doc writer', 'drafts help docs for repeat questions', 'Count customer questions from the last 14 days. When the same question appears three or more times, write a short help doc with a clear title, steps, and a screenshot suggestion.', '0 7 * * *', 'UTC', '[]', '["signals.read","help_center.write"]', 3);
INSERT INTO agents (id, department_id, name, job, instructions, schedule_cron, schedule_tz, event_types, tools, sort_order) VALUES ('support-weekly', 'support', 'Failure analyst', 'sums up what recent tickets say broke', 'Review this week of tickets and tags. Identify the top three things that broke, how many customers were affected, and one concrete fix for each. Keep it short.', '0 8 * * 1', 'UTC', '[]', '["tickets.read","metrics.read"]', 4);
INSERT INTO agents (id, department_id, name, job, instructions, schedule_cron, schedule_tz, event_types, tools, sort_order) VALUES ('content-idea', 'content', 'Idea miner', 'turns each customer question into a post idea', 'Turn real customer questions into specific, useful post ideas. Name the audience, the promise, and the format. Never invent customer quotes.', NULL, 'UTC', '["question.received"]', '["signals.read"]', 1);
INSERT INTO agents (id, department_id, name, job, instructions, schedule_cron, schedule_tz, event_types, tools, sort_order) VALUES ('content-draft', 'content', 'Voice writer', 'writes the draft in your voice', 'Write the draft in the owner’s voice: plain words, short sentences, concrete examples, no hype. Prepare the post as a publishable package and stop before publishing.', '0 10 * * 1,3,5', 'UTC', '[]', '["voice_guide.read","post.publish"]', 2);
INSERT INTO agents (id, department_id, name, job, instructions, schedule_cron, schedule_tz, event_types, tools, sort_order) VALUES ('content-image', 'content', 'Visual maker', 'drafts an image idea', 'Create one on-brand image concept for the draft: a clear visual metaphor, text overlay under seven words, and alt text. Return an SVG or image prompt.', NULL, 'UTC', '[]', '["image.generate"]', 3);
INSERT INTO agents (id, department_id, name, job, instructions, schedule_cron, schedule_tz, event_types, tools, sort_order) VALUES ('content-clips', 'content', 'Clip cutter', 'plans clips from a transcript you paste', 'Find the strongest three moments in the long video. For each, give start and end timestamps, a hook caption, and why it stands alone. Queue clips for approval before posting.', NULL, 'UTC', '[]', '["video.transcribe","video.clip","post.publish"]', 4);
INSERT INTO agents (id, department_id, name, job, instructions, schedule_cron, schedule_tz, event_types, tools, sort_order) VALUES ('sales-list', 'sales', 'List builder', 'drafts a list of who fits', 'Build a focused list of 20 accounts that match the ideal customer profile. Include company, contact, fit signal, and source. Exclude current customers and competitors.', NULL, 'UTC', '[]', '["crm.read","web.search"]', 1);
INSERT INTO agents (id, department_id, name, job, instructions, schedule_cron, schedule_tz, event_types, tools, sort_order) VALUES ('sales-research', 'sales', 'Account researcher', 'sums up what you know about a lead', 'For each new lead, find one specific, timely reason to reach out. Summarize their business, the likely pain, and a personalized opening line. Cite where you found it.', NULL, 'UTC', '["lead.added"]', '["web.search","web.fetch"]', 2);
INSERT INTO agents (id, department_id, name, job, instructions, schedule_cron, schedule_tz, event_types, tools, sort_order) VALUES ('sales-first-touch', 'sales', 'First-touch writer', 'drafts the first message', 'Write a short first message: one personalized observation, one relevant outcome, one low-friction question. No new discounts or prices without approval.', '0 10 * * 2,4', 'UTC', '[]', '["email.draft"]', 3);
INSERT INTO agents (id, department_id, name, job, instructions, schedule_cron, schedule_tz, event_types, tools, sort_order) VALUES ('sales-followup', 'sales', 'Follow-up', 'drafts follow-ups', 'Write the next follow-up for every unanswered thread. Add one new piece of value each time, keep it under 80 words, and stop after four touches.', NULL, 'UTC', '[]', '["email.draft","crm.read"]', 4);
INSERT INTO agents (id, department_id, name, job, instructions, schedule_cron, schedule_tz, event_types, tools, sort_order) VALUES ('research-pricing', 'research', 'Pricing watcher', 'compares competitor prices you give it', 'Check the tracked competitor pricing pages. Report only changes since last week with old price, new price, effective date, and source link. Read only; never contact anyone.', NULL, 'UTC', '[]', '["web.fetch","web.search"]', 1);
INSERT INTO agents (id, department_id, name, job, instructions, schedule_cron, schedule_tz, event_types, tools, sort_order) VALUES ('research-reviews', 'research', 'Review reader', 'sorts reviews you paste into themes', 'Read new reviews in the category. Cluster them into themes, note what buyers praise and complain about, and quote representative snippets with sources. Read only.', NULL, 'UTC', '[]', '["web.fetch"]', 2);
INSERT INTO agents (id, department_id, name, job, instructions, schedule_cron, schedule_tz, event_types, tools, sort_order) VALUES ('research-voice', 'research', 'Demand tracker', 'sums up what customers ask for', 'Cluster recent customer questions and feature requests. Rank what keeps coming up, show counts, and label each as answer, fix, or build. Read only.', '0 9 * * 5', 'UTC', '[]', '["signals.read","tickets.read"]', 3);
INSERT INTO agents (id, department_id, name, job, instructions, schedule_cron, schedule_tz, event_types, tools, sort_order) VALUES ('research-brief', 'research', 'Monday brief', 'writes your Monday brief', 'Write a one-page Monday brief: three things that changed, two decisions waiting for the owner, and one number to watch. Link every claim to a source. Read only.', '0 6 * * 1', 'UTC', '[]', '["signals.read","metrics.read","web.fetch"]', 4);
INSERT INTO agents (id, department_id, name, job, instructions, schedule_cron, schedule_tz, event_types, tools, sort_order) VALUES ('finance-invoices', 'finance', 'Invoice clerk', 'drafts invoices and reminders', 'Prepare invoices due to be sent and polite reminders for overdue invoices. Include customer, amount, due date, and suggested message. Never send until the owner approves.', NULL, 'UTC', '[]', '["invoices.read","invoices.send","payments.charge"]', 1);
INSERT INTO agents (id, department_id, name, job, instructions, schedule_cron, schedule_tz, event_types, tools, sort_order) VALUES ('finance-charges', 'finance', 'Expense sorter', 'categorizes recent charges', 'Categorize each new charge into the chart of accounts, flag duplicates or unusual amounts, and note whether it is deductible. Do not move money.', '0 18 * * *', 'UTC', '["charge.created"]', '["charges.read","ledger.categorize"]', 2);
INSERT INTO agents (id, department_id, name, job, instructions, schedule_cron, schedule_tz, event_types, tools, sort_order) VALUES ('finance-tools', 'finance', 'SaaS auditor', 'looks for tools you may not need', 'Compare paid tools against active seats and last-use dates. Flag anything unused for 30+ days with monthly cost and annual savings. Recommend cancel or keep. Do not cancel.', NULL, 'UTC', '[]', '["billing.read","usage.read"]', 3);
INSERT INTO agents (id, department_id, name, job, instructions, schedule_cron, schedule_tz, event_types, tools, sort_order) VALUES ('finance-weekly', 'finance', 'Numbers writer', 'sums up numbers you give it', 'Write the weekly finance snapshot: cash in, cash out, overdue invoices, new charges to review, and one variance from plan. Use exact figures and keep it under 150 words.', '0 16 * * 5', 'UTC', '[]', '["ledger.read","metrics.read"]', 4);

INSERT INTO settings (key, value) VALUES
  ('org_name', 'My Company'),
  ('owner_name', 'Owner'),
  ('provider', 'simulation'),
  ('model', '@cf/openai/gpt-oss-120b'),
  ('base_url', ''),
  ('timezone', 'UTC'),
  ('schedule_enabled', '1'),
  ('monthly_budget_usd', '25'),
  ('demo_mode', '0');
