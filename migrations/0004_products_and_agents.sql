-- Connected products (docs/connect-contract.md). A product is a connected tool that declares events and operations.
-- Only adds tables and columns, so 0.3.0 code can still run against the database.

CREATE TABLE product_events (
  source_id TEXT NOT NULL REFERENCES signal_sources(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  department TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  -- The built-in signal type this counts as, so that agents that sum up signals can read it.
  kind TEXT NOT NULL,
  PRIMARY KEY (source_id, type)
);

-- The agents the owner gave each event to. Events wait at the product until there is one.
CREATE TABLE product_event_agents (
  source_id TEXT NOT NULL,
  type TEXT NOT NULL,
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  -- The one agent that may propose operations. The others only write for the owner.
  acts INTEGER NOT NULL DEFAULT 0 CHECK (acts IN (0, 1)),
  PRIMARY KEY (source_id, type, agent_id),
  FOREIGN KEY (source_id, type) REFERENCES product_events(source_id, type) ON DELETE CASCADE
);
CREATE UNIQUE INDEX idx_product_event_actor ON product_event_agents(source_id, type) WHERE acts = 1;

CREATE TABLE product_operations (
  source_id TEXT NOT NULL REFERENCES signal_sources(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  params TEXT NOT NULL,
  expires_after_hours INTEGER NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  PRIMARY KEY (source_id, name)
);

-- What an agent proposed, and what the product reported back.
CREATE TABLE proposals (
  id TEXT PRIMARY KEY,
  approval_id TEXT NOT NULL REFERENCES approvals(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES signal_sources(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  params TEXT NOT NULL DEFAULT '{}',
  schema TEXT NOT NULL DEFAULT '{}',
  event_id TEXT NOT NULL,
  record TEXT NOT NULL,
  version TEXT,
  expires_after_hours INTEGER NOT NULL,
  status TEXT CHECK (status IS NULL OR status IN ('done', 'failed', 'stale', 'expired', 'unsupported')),
  retryable INTEGER NOT NULL DEFAULT 0 CHECK (retryable IN (0, 1)),
  detail TEXT,
  url TEXT,
  reported_at TEXT
);
CREATE INDEX idx_proposals_approval ON proposals(approval_id);
CREATE INDEX idx_proposals_open ON proposals(source_id) WHERE status IS NULL OR retryable = 1;

ALTER TABLE signals ADD COLUMN kind TEXT;
ALTER TABLE signals ADD COLUMN source_id TEXT;
ALTER TABLE signals ADD COLUMN external_id TEXT;
ALTER TABLE signals ADD COLUMN record TEXT;
ALTER TABLE signals ADD COLUMN record_version TEXT;
ALTER TABLE signals ADD COLUMN language TEXT;
CREATE INDEX idx_signals_record ON signals(source_id, record);

-- Agents start in a catalogue, and the owner adds the ones there is work for.
-- An agent that is not added is always disabled, so 0.3.0 code treats it as paused.
ALTER TABLE agents ADD COLUMN added INTEGER NOT NULL DEFAULT 1 CHECK (added IN (0, 1));
-- The owner chose to start it by hand, so having no other source of work is expected.
ALTER TABLE agents ADD COLUMN by_hand INTEGER NOT NULL DEFAULT 1 CHECK (by_hand IN (0, 1));

-- A new workspace starts empty. One that has been used keeps its agents.
UPDATE agents SET added = 0, enabled = 0
WHERE NOT EXISTS (SELECT 1 FROM runs) AND NOT EXISTS (SELECT 1 FROM signals)
  AND NOT EXISTS (SELECT 1 FROM signal_sources) AND NOT EXISTS (SELECT 1 FROM audit_log);

-- Each agent's role is now fixed in src/shared/agents.ts, and this column holds only the owner's guidance.
-- Text the owner changed stays. The defaults go.
UPDATE agents SET instructions = '' WHERE id = 'support-reply' AND instructions = 'Draft a warm, direct reply to each new ticket. Resolve what you can from the help center. If the customer asks for money back, prepare the refund request instead of promising it.';
UPDATE agents SET instructions = '' WHERE id = 'support-tag' AND instructions = 'Read each new ticket and apply one root-cause tag plus up to two secondary tags. Prefer specific causes over vague labels. Flag possible bugs for the weekly failure report.';
UPDATE agents SET instructions = '' WHERE id = 'support-docs' AND instructions = 'Count customer questions from the last 14 days. When the same question appears three or more times, write a short help doc with a clear title, steps, and a screenshot suggestion.';
UPDATE agents SET instructions = '' WHERE id = 'support-weekly' AND instructions = 'Review this week of tickets and tags. Identify the top three things that broke, how many customers were affected, and one concrete fix for each. Keep it short.';
UPDATE agents SET instructions = '' WHERE id = 'content-idea' AND instructions = 'Turn real customer questions into specific, useful post ideas. Name the audience, the promise, and the format. Never invent customer quotes.';
UPDATE agents SET instructions = '' WHERE id = 'content-draft' AND instructions = 'Write the draft in the owner’s voice: plain words, short sentences, concrete examples, no hype. Prepare the post as a publishable package and stop before publishing.';
UPDATE agents SET instructions = '' WHERE id = 'content-image' AND instructions = 'Create one on-brand image concept for the draft: a clear visual metaphor, text overlay under seven words, and alt text. Return an SVG or image prompt.';
UPDATE agents SET instructions = '' WHERE id = 'content-clips' AND instructions = 'Find the strongest three moments in the long video. For each, give start and end timestamps, a hook caption, and why it stands alone. Queue clips for approval before posting.';
UPDATE agents SET instructions = '' WHERE id = 'sales-list' AND instructions = 'Build a focused list of 20 accounts that match the ideal customer profile. Include company, contact, fit signal, and source. Exclude current customers and competitors.';
UPDATE agents SET instructions = '' WHERE id = 'sales-research' AND instructions = 'For each new lead, find one specific, timely reason to reach out. Summarize their business, the likely pain, and a personalized opening line. Cite where you found it.';
UPDATE agents SET instructions = '' WHERE id = 'sales-first-touch' AND instructions = 'Write a short first message: one personalized observation, one relevant outcome, one low-friction question. No new discounts or prices without approval.';
UPDATE agents SET instructions = '' WHERE id = 'sales-followup' AND instructions = 'Write the next follow-up for every unanswered thread. Add one new piece of value each time, keep it under 80 words, and stop after four touches.';
UPDATE agents SET instructions = '' WHERE id = 'research-pricing' AND instructions = 'Check the tracked competitor pricing pages. Report only changes since last week with old price, new price, effective date, and source link. Read only; never contact anyone.';
UPDATE agents SET instructions = '' WHERE id = 'research-reviews' AND instructions = 'Read new reviews in the category. Cluster them into themes, note what buyers praise and complain about, and quote representative snippets with sources. Read only.';
UPDATE agents SET instructions = '' WHERE id = 'research-voice' AND instructions = 'Cluster recent customer questions and feature requests. Rank what keeps coming up, show counts, and label each as answer, fix, or build. Read only.';
UPDATE agents SET instructions = '' WHERE id = 'research-brief' AND instructions = 'Write a one-page Monday brief: three things that changed, two decisions waiting for the owner, and one number to watch. Link every claim to a source. Read only.';
UPDATE agents SET instructions = '' WHERE id = 'finance-invoices' AND instructions = 'Prepare invoices due to be sent and polite reminders for overdue invoices. Include customer, amount, due date, and suggested message. Never send until the owner approves.';
UPDATE agents SET instructions = '' WHERE id = 'finance-charges' AND instructions = 'Categorize each new charge into the chart of accounts, flag duplicates or unusual amounts, and note whether it is deductible. Do not move money.';
UPDATE agents SET instructions = '' WHERE id = 'finance-tools' AND instructions = 'Compare paid tools against active seats and last-use dates. Flag anything unused for 30+ days with monthly cost and annual savings. Recommend cancel or keep. Do not cancel.';
UPDATE agents SET instructions = '' WHERE id = 'finance-weekly' AND instructions = 'Write the weekly finance snapshot: cash in, cash out, overdue invoices, new charges to review, and one variance from plan. Use exact figures and keep it under 150 words.';
UPDATE agents SET job = 'drafts a reply to each message' WHERE id = 'support-reply';

-- Seven agents remain. The others keep their rows, so that past work still has a name, but can no longer run.
UPDATE agents SET added = 0, enabled = 0, next_run_at = NULL
WHERE id NOT IN ('support-reply', 'content-idea', 'content-draft', 'sales-first-touch', 'research-brief', 'finance-invoices', 'finance-charges');
UPDATE agents SET name = 'Writer', job = 'drafts posts, guides, and help pages' WHERE id = 'content-draft';
UPDATE agents SET name = 'Sales writer', job = 'drafts first messages and follow-ups' WHERE id = 'sales-first-touch';
-- It takes over new leads from the account researcher.
UPDATE agents SET event_types = '["lead.added"]' WHERE id = 'sales-first-touch' AND event_types = '[]';
UPDATE agents SET name = 'Weekly review', job = 'sums up the week, and what needs you' WHERE id = 'research-brief';
UPDATE agents SET job = 'turns customer questions into topics' WHERE id = 'content-idea';
UPDATE agents SET job = 'sorts charges and paid tools' WHERE id = 'finance-charges';
UPDATE departments SET tagline = 'Answers the people who write to you.' WHERE id = 'support';
UPDATE departments SET tagline = 'Turns customer questions into posts and guides.',
  gate_description = 'Posts and guides wait until you approve them.' WHERE id = 'content';
UPDATE departments SET tagline = 'Writes to possible customers.' WHERE id = 'sales';
UPDATE departments SET tagline = 'Sums up what happened and what people ask for.' WHERE id = 'research';
UPDATE departments SET tagline = 'Prepares invoices and sorts charges.' WHERE id = 'finance';
