-- Design exercise only. This schema is not a migration of the production job store.
-- An authorized scope identifies the owner and project. Never take it from the seed.
PRAGMA foreign_keys = ON;

CREATE TABLE generation (
  scope TEXT NOT NULL,
  job_id TEXT NOT NULL,
  seed_id TEXT NOT NULL,
  intent_id TEXT NOT NULL,
  parent_job_id TEXT,
  recipe_hash TEXT NOT NULL,
  frozen_input TEXT NOT NULL CHECK (json_valid(frozen_input)),
  submitted_ms INTEGER NOT NULL,
  PRIMARY KEY (scope, job_id),
  UNIQUE (scope, intent_id)
);
CREATE INDEX generation_by_seed ON generation(scope, seed_id, submitted_ms DESC);
CREATE INDEX generation_by_recipe ON generation(scope, recipe_hash);

-- Each row is an occurrence, so repeated bytes need not lose a role, order or job.
CREATE TABLE generation_asset (
  scope TEXT NOT NULL,
  job_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('input', 'output')),
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'audio')),
  digest TEXT NOT NULL CHECK (
    length(digest) = 71 AND substr(digest, 1, 7) = 'sha256:' AND
    substr(digest, 8) NOT GLOB '*[^a-f0-9]*'
  ),
  original_path TEXT NOT NULL,
  role TEXT NOT NULL,
  byte_count INTEGER NOT NULL CHECK (byte_count > 0),
  mime TEXT NOT NULL,
  PRIMARY KEY (scope, job_id, direction, ordinal),
  FOREIGN KEY (scope, job_id) REFERENCES generation(scope, job_id) ON DELETE CASCADE
);
CREATE INDEX assets_by_hash ON generation_asset(scope, digest, direction);

-- Rebuildable location cache. Different paths can point at the same inode or bytes.
CREATE TABLE file_location (
  scope TEXT NOT NULL,
  relative_path TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  revision TEXT NOT NULL,
  digest TEXT NOT NULL,
  verified_ms INTEGER NOT NULL,
  PRIMARY KEY (scope, relative_path)
);
CREATE INDEX locations_by_entry ON file_location(scope, entry_id);
CREATE INDEX locations_by_hash ON file_location(scope, digest);

-- Optional immutable reference copies. Storage is private and scoped even on a hash match.
CREATE TABLE reference_copy (
  scope TEXT NOT NULL,
  digest TEXT NOT NULL,
  object_key TEXT NOT NULL,
  byte_count INTEGER NOT NULL CHECK (byte_count > 0),
  PRIMARY KEY (scope, digest),
  UNIQUE (scope, object_key)
);
