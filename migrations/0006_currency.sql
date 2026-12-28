-- Amounts need a currency. Earlier ones stay unknown rather than guessed, except the demo data, which is in USD.
ALTER TABLE approvals ADD COLUMN currency TEXT;
UPDATE approvals SET currency = 'USD' WHERE id LIKE 'apr-seed-%' AND amount_cents IS NOT NULL;
