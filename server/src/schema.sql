CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS matches (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('upcoming', 'live', 'paused', 'completed')),
  loops       BOOLEAN NOT NULL DEFAULT false,
  teams       JSONB NOT NULL,
  total_overs INTEGER NOT NULL,
  interval_ms INTEGER NOT NULL DEFAULT 2500,
  state       JSONB NOT NULL,             -- shared/cricket.js state after last_seq
  last_seq    INTEGER NOT NULL DEFAULT 0  -- the row lock on this makes seq gap-free
);

CREATE TABLE IF NOT EXISTS balls (
  match_id   TEXT NOT NULL REFERENCES matches(id),
  seq        INTEGER NOT NULL,
  round      INTEGER NOT NULL,
  innings    INTEGER NOT NULL,
  over       INTEGER NOT NULL,
  data       JSONB NOT NULL,
  commentary TEXT NOT NULL,
  commentary_source TEXT NOT NULL,
  PRIMARY KEY (match_id, seq)             -- also the index for "every ball after seq"
);
CREATE INDEX IF NOT EXISTS balls_by_round ON balls (match_id, round, seq);

CREATE TABLE IF NOT EXISTS predictions (
  id         SERIAL PRIMARY KEY,
  match_id   TEXT NOT NULL REFERENCES matches(id),
  user_id    INTEGER NOT NULL REFERENCES users(id),
  round      INTEGER NOT NULL,
  innings    INTEGER NOT NULL,
  over       INTEGER NOT NULL,
  bucket     TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  status     TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'scored', 'void')),
  actual_runs INTEGER,
  points     INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (match_id, round, innings, over, user_id) -- one prediction per fan per over
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id         SERIAL PRIMARY KEY,
  match_id   TEXT NOT NULL REFERENCES matches(id),
  user_id    INTEGER NOT NULL REFERENCES users(id),
  text       TEXT NOT NULL,
  status     TEXT NOT NULL CHECK (status IN ('visible', 'blocked')),
  reason     TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_by_match ON chat_messages (match_id, status, id);

CREATE TABLE IF NOT EXISTS summaries (
  match_id   TEXT NOT NULL REFERENCES matches(id),
  round      INTEGER NOT NULL,
  innings    INTEGER NOT NULL,
  data       JSONB NOT NULL,
  PRIMARY KEY (match_id, round, innings)
);

-- AI commentary lines that passed validation, with names replaced by placeholders.
CREATE TABLE IF NOT EXISTS commentary_bank (
  scene TEXT NOT NULL,
  line  TEXT NOT NULL,
  PRIMARY KEY (scene, line)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint     TEXT PRIMARY KEY,
  match_id     TEXT NOT NULL REFERENCES matches(id),
  subscription JSONB NOT NULL,
  expires_at   TIMESTAMPTZ NOT NULL
);

-- Which server instance runs the simulator. See runner.js.
CREATE TABLE IF NOT EXISTS leases (
  name       TEXT PRIMARY KEY,
  holder     TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value JSONB NOT NULL
);
