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
