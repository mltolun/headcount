-- The OpenAI-compatible provider API key, encrypted at rest and managed from Settings.
-- One row per workspace; the plaintext key is never stored or returned.
CREATE TABLE IF NOT EXISTS provider_credentials (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  api_key_ciphertext TEXT NOT NULL,
  api_key_hint TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
