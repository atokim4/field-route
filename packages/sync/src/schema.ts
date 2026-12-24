export const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS stops (
  id TEXT NOT NULL, worker_id TEXT NOT NULL, route_date TEXT NOT NULL, position INTEGER NOT NULL,
  json TEXT NOT NULL,
  moved_away INTEGER NOT NULL DEFAULT 0,   -- no longer ours; shown only if we recorded work on it
  PRIMARY KEY (worker_id, id)
);
CREATE TABLE IF NOT EXISTS actions (
  n INTEGER PRIMARY KEY AUTOINCREMENT,      -- order in which the worker acted
  id TEXT NOT NULL UNIQUE,                  -- idempotency key
  intent TEXT NOT NULL,                     -- which tap this was; a second tap finds the first
  worker_id TEXT NOT NULL, stop_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL, payload TEXT NOT NULL,
  base_version INTEGER NOT NULL, phone_time INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','sent','attention')),
  receipt TEXT, problem TEXT,
  UNIQUE (worker_id, intent),
  UNIQUE (worker_id, stop_id, seq)
);
CREATE INDEX IF NOT EXISTS actions_open ON actions (worker_id, n) WHERE state <> 'sent';
CREATE TABLE IF NOT EXISTS photos (
  id TEXT PRIMARY KEY, action_id TEXT NOT NULL REFERENCES actions(id),
  file TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL,
  sent_bytes INTEGER NOT NULL DEFAULT 0, restarts INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','sent','attention')),
  problem TEXT
);
CREATE INDEX IF NOT EXISTS photos_open ON photos (action_id) WHERE state <> 'sent';
`
