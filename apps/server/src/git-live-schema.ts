export const gitLiveSchema = `
CREATE TABLE IF NOT EXISTS git_live_repositories (
  repo BIGINT PRIMARY KEY, journal BIGINT NOT NULL, since TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS git_live_accounts (
  repo BIGINT NOT NULL, actor BIGINT NOT NULL, balance BIGINT NOT NULL DEFAULT 0 CHECK(balance>=0),
  duration BIGINT NOT NULL DEFAULT 0, count BIGINT NOT NULL DEFAULT 0,
  presence JSONB NOT NULL DEFAULT '{"sessions":{},"intervals":[]}', PRIMARY KEY(repo,actor)
);
CREATE TABLE IF NOT EXISTS git_live_history (
  repo BIGINT NOT NULL, actor BIGINT NOT NULL, number BIGINT NOT NULL, id TEXT NOT NULL, receipt JSONB NOT NULL,
  PRIMARY KEY(repo,actor,number), UNIQUE(repo,actor,id)
);
CREATE TABLE IF NOT EXISTS git_live_rooms (
  repo BIGINT NOT NULL, issue BIGINT NOT NULL, tail BIGINT NOT NULL DEFAULT 0, PRIMARY KEY(repo,issue)
);
-- Native entry signatures cover the serialized parts, including their key order.
CREATE TABLE IF NOT EXISTS git_live_batches (
  repo BIGINT NOT NULL, issue BIGINT NOT NULL, seq BIGINT NOT NULL, batch JSON NOT NULL,
  PRIMARY KEY(repo,issue,seq)
);
CREATE TABLE IF NOT EXISTS git_live_entry_ids (repo BIGINT NOT NULL, id TEXT NOT NULL, PRIMARY KEY(repo,id));
`;

export const gitArchiveSchema = `
ALTER TABLE git_live_repositories ADD COLUMN IF NOT EXISTS paused BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE git_live_repositories ADD COLUMN IF NOT EXISTS proof_key UUID NOT NULL DEFAULT gen_random_uuid();
CREATE TABLE IF NOT EXISTS git_live_conflicts (
  repo BIGINT NOT NULL, issue BIGINT NOT NULL, seq BIGINT NOT NULL, digest BYTEA NOT NULL,
  PRIMARY KEY(repo,issue,seq,digest)
);
ALTER TABLE git_live_rooms ADD COLUMN IF NOT EXISTS digest BYTEA NOT NULL DEFAULT decode(repeat('00',32),'hex');
CREATE TABLE IF NOT EXISTS git_live_cold (
  repo BIGINT NOT NULL, issue BIGINT NOT NULL, first_seq BIGINT NOT NULL,
  last_seq BIGINT NOT NULL CHECK(last_seq BETWEEN first_seq AND first_seq+99),
  payload BYTEA NOT NULL, checksum BYTEA NOT NULL, PRIMARY KEY(repo,issue,first_seq)
);
ALTER TABLE git_live_batches ADD COLUMN IF NOT EXISTS digest BYTEA;
ALTER TABLE git_live_batches ADD COLUMN IF NOT EXISTS cold_start BIGINT;
ALTER TABLE git_live_batches ALTER COLUMN batch DROP NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='git_live_batches'::regclass AND conname='live_storage') THEN
    ALTER TABLE git_live_batches ADD CONSTRAINT live_storage CHECK((batch IS NULL) <> (cold_start IS NULL)),
      ADD CONSTRAINT live_segment FOREIGN KEY(repo,issue,cold_start) REFERENCES git_live_cold(repo,issue,first_seq);
  END IF;
END $$;
`;
