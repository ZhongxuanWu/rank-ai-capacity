-- One row per (voter, pair). Voting the same pair again changes the answer instead of adding a vote.
-- a < b always; `winner` is the capability the voter thinks arrives sooner.
CREATE TABLE votes (
  voter      TEXT    NOT NULL,
  a          INTEGER NOT NULL,
  b          INTEGER NOT NULL,
  winner     INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (voter, a, b),
  CHECK (a < b AND (winner = a OR winner = b))
) WITHOUT ROWID;

-- Running totals per pair, kept in sync by the triggers below. The ranking reads only this table.
CREATE TABLE pairs (
  a        INTEGER NOT NULL,
  b        INTEGER NOT NULL,
  a_sooner INTEGER NOT NULL DEFAULT 0,
  b_sooner INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (a, b)
) WITHOUT ROWID;

CREATE TABLE voters (
  voter      TEXT    PRIMARY KEY,
  first_seen INTEGER NOT NULL
) WITHOUT ROWID;

-- votes: distinct (voter, pair) votes. voters: distinct voters.
-- version: bumps on every change, so the cached ranking knows when it is stale.
CREATE TABLE counters (
  name  TEXT    PRIMARY KEY,
  value INTEGER NOT NULL
) WITHOUT ROWID;
INSERT INTO counters (name, value) VALUES ('votes', 0), ('voters', 0), ('version', 0);

-- The last computed ranking, served to everyone until it goes stale.
CREATE TABLE snapshot (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  computed_at INTEGER NOT NULL,
  version     INTEGER NOT NULL,
  body        TEXT    NOT NULL
);

-- Per-IP vote counters for rate limiting. Keys look like "m:<minute>:<iphash>". Old rows are removed by the cron job.
CREATE TABLE rate_limits (
  key        TEXT    PRIMARY KEY,
  count      INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TRIGGER votes_after_insert AFTER INSERT ON votes
BEGIN
  INSERT INTO pairs (a, b, a_sooner, b_sooner)
  VALUES (NEW.a, NEW.b, NEW.winner = NEW.a, NEW.winner = NEW.b)
  ON CONFLICT (a, b) DO UPDATE SET
    a_sooner = a_sooner + (NEW.winner = NEW.a),
    b_sooner = b_sooner + (NEW.winner = NEW.b);
  UPDATE counters SET value = value + 1 WHERE name IN ('votes', 'version');
END;

CREATE TRIGGER votes_after_change AFTER UPDATE OF winner ON votes
WHEN OLD.winner <> NEW.winner
BEGIN
  UPDATE pairs SET
    a_sooner = a_sooner + (NEW.winner = NEW.a) - (OLD.winner = OLD.a),
    b_sooner = b_sooner + (NEW.winner = NEW.b) - (OLD.winner = OLD.b)
  WHERE a = NEW.a AND b = NEW.b;
  UPDATE counters SET value = value + 1 WHERE name = 'version';
END;

CREATE TRIGGER voters_after_insert AFTER INSERT ON voters
BEGIN
  UPDATE counters SET value = value + 1 WHERE name = 'voters';
END;
