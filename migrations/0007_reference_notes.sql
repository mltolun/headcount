-- Facts the owner writes down for a department's agents, such as help articles or a price list.
ALTER TABLE departments ADD COLUMN notes TEXT NOT NULL DEFAULT '';

-- These jobs need data that nothing supplies. New installations start them without a schedule;
-- a workspace with any history keeps the owner's choices.
UPDATE agents SET schedule_cron = NULL, next_run_at = NULL
WHERE NOT EXISTS (SELECT 1 FROM runs)
  AND id IN ('content-image', 'content-clips', 'sales-list', 'sales-followup', 'research-pricing',
             'research-reviews', 'finance-invoices', 'finance-tools');
