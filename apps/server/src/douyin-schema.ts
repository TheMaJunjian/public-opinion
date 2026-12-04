// Private login records are separate from the public discussion and ledger.
export const douyinSchema = `
CREATE TABLE IF NOT EXISTS douyin_identities(subject TEXT PRIMARY KEY, "userId" TEXT UNIQUE NOT NULL REFERENCES users(id));
CREATE TABLE IF NOT EXISTS douyin_login_flows(
  token TEXT PRIMARY KEY, browser TEXT NOT NULL, subject TEXT, destination TEXT NOT NULL, expires BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS douyin_login_expiry ON douyin_login_flows(expires);`;
