-- A withdrawal is a page fingerprint only. No visitor or source text.
CREATE TABLE IF NOT EXISTS withdrawn (
  key TEXT PRIMARY KEY NOT NULL CHECK(length(key)=64 AND key NOT GLOB '*[^0-9a-f]*')
) WITHOUT ROWID;
