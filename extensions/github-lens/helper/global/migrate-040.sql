-- One-time D1 upgrade of the 14,000-character v1 check. Use an atomic D1 migration.
-- Keys, valid rows and revisions are copied unchanged. A failed copy aborts the migration.
CREATE TABLE graphs_040 (
  key TEXT PRIMARY KEY NOT NULL CHECK(length(key)=64 AND key NOT GLOB '*[^0-9a-f]*'),
  rows_json TEXT NOT NULL CHECK(length(rows_json)<=84000 AND json_valid(rows_json)),
  revision TEXT NOT NULL CHECK(length(revision)=64)
) WITHOUT ROWID;
INSERT INTO graphs_040 SELECT key,rows_json,revision FROM graphs;
DROP TABLE graphs;
ALTER TABLE graphs_040 RENAME TO graphs;
UPDATE usage_counter SET total=(SELECT count(*) FROM graphs) WHERE id=1;
CREATE TRIGGER IF NOT EXISTS graph_added AFTER INSERT ON graphs
BEGIN
  UPDATE usage_counter SET total=total+1 WHERE id=1;
END;
CREATE TRIGGER IF NOT EXISTS graph_removed AFTER DELETE ON graphs
BEGIN
  UPDATE usage_counter SET total=total-1 WHERE id=1;
END;
