-- The passcode the owner creates in the browser. Only a keyed hash is stored.
CREATE TABLE IF NOT EXISTS owner_auth (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  salt TEXT NOT NULL,
  hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
