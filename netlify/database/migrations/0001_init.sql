-- The Daily Diff schema. UUID keys everywhere so rows never collide
-- across deploy-preview database branches.

CREATE TABLE repos (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name     text NOT NULL UNIQUE,          -- lowercased "owner/name"
  display_name  text NOT NULL,                 -- as GitHub spells it
  description   text,
  stars         integer,
  fetched_since timestamptz,                   -- earliest commit date we hold
  fetched_at    timestamptz,                   -- last time we asked GitHub
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE commits (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  repo_id       uuid NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  sha           text NOT NULL,
  message       text NOT NULL,                 -- first line only
  author        text,
  author_avatar text,
  committed_at  timestamptz NOT NULL,
  useful        boolean NOT NULL DEFAULT true, -- false for bots, merges, release bumps
  tsv           tsvector GENERATED ALWAYS AS (to_tsvector('simple', message)) STORED,
  UNIQUE (repo_id, sha)
);
CREATE INDEX commits_tsv_idx ON commits USING GIN (tsv);
CREATE INDEX commits_repo_time_idx ON commits (repo_id, committed_at);

CREATE TABLE puzzles (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  repo_id      uuid NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  puzzle_date  date NOT NULL,
  data         jsonb NOT NULL,                 -- grid, clues, answers, source commits
  window_days  integer NOT NULL,
  gen_ms       integer,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (repo_id, puzzle_date)
);

CREATE TABLE solves (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  puzzle_id   uuid NOT NULL REFERENCES puzzles(id) ON DELETE CASCADE,
  player_id   uuid NOT NULL,
  name        text,
  seconds     integer NOT NULL CHECK (seconds > 0),
  checks      integer NOT NULL DEFAULT 0,
  is_demo     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (puzzle_id, player_id)
);
CREATE INDEX solves_puzzle_idx ON solves (puzzle_id, seconds);
CREATE INDEX solves_player_idx ON solves (player_id, created_at);
