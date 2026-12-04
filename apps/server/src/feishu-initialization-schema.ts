export const feishuInitializationSchema = `
CREATE TABLE IF NOT EXISTS feishu_meeting_initializations (
  source_hash TEXT PRIMARY KEY,
  phase TEXT NOT NULL CHECK (phase IN ('preparing', 'granting', 'completed')),
  grant_hash TEXT
);`;
