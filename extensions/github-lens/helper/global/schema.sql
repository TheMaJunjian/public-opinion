-- One catalog shared across all supported public sites. No accounts, source
-- content, source URLs or client data are stored. The primary key is ordered
-- so a one-byte prefix maps to a small contiguous range.
CREATE TABLE IF NOT EXISTS graphs (
  key TEXT PRIMARY KEY NOT NULL CHECK(length(key)=64 AND key NOT GLOB '*[^0-9a-f]*'),
  rows_json TEXT NOT NULL CHECK(length(rows_json)<=84000 AND json_valid(rows_json)),
  revision TEXT NOT NULL CHECK(length(revision)=64)
) WITHOUT ROWID;

-- Keep capacity checks constant-time and in the same transaction as the write.
CREATE TABLE IF NOT EXISTS usage_counter (
  id INTEGER PRIMARY KEY CHECK (id=1),
  total INTEGER NOT NULL CHECK (total>=0)
);
INSERT OR IGNORE INTO usage_counter(id,total) SELECT 1, count(*) FROM graphs;
CREATE TRIGGER IF NOT EXISTS graph_added AFTER INSERT ON graphs
BEGIN
  UPDATE usage_counter SET total=total+1 WHERE id=1;
END;
CREATE TRIGGER IF NOT EXISTS graph_removed AFTER DELETE ON graphs
BEGIN
  UPDATE usage_counter SET total=total-1 WHERE id=1;
END;
-- A withdrawal is a page fingerprint only. No visitor or source text.
CREATE TABLE IF NOT EXISTS withdrawn (
  key TEXT PRIMARY KEY NOT NULL CHECK(length(key)=64 AND key NOT GLOB '*[^0-9a-f]*')
) WITHOUT ROWID;
