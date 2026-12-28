-- Job descriptions say what an agent can do with what it is given: it drafts, and cannot send or browse.
UPDATE agents SET job = 'drafts a reply to each new ticket' WHERE id = 'support-reply';
UPDATE agents SET job = 'drafts help docs for repeat questions' WHERE id = 'support-docs';
UPDATE agents SET job = 'sums up what recent tickets say broke' WHERE id = 'support-weekly';
UPDATE agents SET job = 'drafts an image idea' WHERE id = 'content-image';
UPDATE agents SET job = 'plans clips from a transcript you paste' WHERE id = 'content-clips';
UPDATE agents SET job = 'drafts a list of who fits' WHERE id = 'sales-list';
UPDATE agents SET job = 'sums up what you know about a lead' WHERE id = 'sales-research';
UPDATE agents SET job = 'drafts follow-ups' WHERE id = 'sales-followup';
UPDATE agents SET job = 'compares competitor prices you give it' WHERE id = 'research-pricing';
UPDATE agents SET job = 'sorts reviews you paste into themes' WHERE id = 'research-reviews';
UPDATE agents SET job = 'sums up what customers ask for' WHERE id = 'research-voice';
UPDATE agents SET job = 'drafts invoices and reminders' WHERE id = 'finance-invoices';
UPDATE agents SET job = 'categorizes recent charges' WHERE id = 'finance-charges';
UPDATE agents SET job = 'looks for tools you may not need' WHERE id = 'finance-tools';
UPDATE agents SET job = 'sums up numbers you give it' WHERE id = 'finance-weekly';
