-- Scheduled output cases. A connected tool can declare an event with trigger "schedule"; the owner configures a
-- schedule, agent, and action, and Headcount creates a normal decision for each due window. The tool fetches it by
-- polling GET /api/connect/v1/decisions, just like a decision for an event it sent.

ALTER TABLE product_events ADD COLUMN trigger TEXT NOT NULL DEFAULT 'event' CHECK (trigger IN ('event', 'schedule'));
ALTER TABLE product_events ADD COLUMN schedule_cron TEXT;
ALTER TABLE product_events ADD COLUMN schedule_tz TEXT NOT NULL DEFAULT 'UTC';
ALTER TABLE product_events ADD COLUMN next_run_at TEXT;
ALTER TABLE product_events ADD COLUMN record_type TEXT;

CREATE INDEX idx_product_events_schedule ON product_events(trigger, next_run_at);
