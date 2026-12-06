export const mailMeetingSchema = `
CREATE TABLE IF NOT EXISTS mail_archive_accounts (
  email TEXT PRIMARY KEY, credential TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS mail_meetings (
  id UUID PRIMARY KEY, title TEXT NOT NULL, owner_email TEXT NOT NULL REFERENCES mail_archive_accounts(email)
);
CREATE TABLE IF NOT EXISTS mail_meeting_members (
  meeting_id UUID NOT NULL REFERENCES mail_meetings(id), email TEXT NOT NULL,
  speaker_id UUID NOT NULL, name TEXT, code_hash TEXT, code_until BIGINT, code_sent BIGINT, attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (meeting_id, email), UNIQUE(meeting_id, name)
);
CREATE TABLE IF NOT EXISTS mail_verified_sessions (
  token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, expires BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS mail_verified_expiry ON mail_verified_sessions(expires);`;

export const mailExchangeSchema = `
ALTER TABLE mail_archive_accounts ADD COLUMN IF NOT EXISTS inbox_cursor TEXT;
CREATE TABLE IF NOT EXISTS mail_peer_rooms (
  email TEXT NOT NULL REFERENCES mail_archive_accounts(email), meeting_id UUID NOT NULL,
  owner_email TEXT NOT NULL, title TEXT NOT NULL, secret TEXT NOT NULL,
  name TEXT, speaker_id UUID, cursor TEXT, last_sync BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY(email, meeting_id)
);
CREATE TABLE IF NOT EXISTS mail_peer_requests (
  email TEXT NOT NULL, meeting_id UUID NOT NULL, id UUID NOT NULL, kind TEXT NOT NULL,
  body TEXT, digest TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'queued', error TEXT,
  created_at BIGINT NOT NULL, retry_at BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY(email, meeting_id, id),
  FOREIGN KEY(email, meeting_id) REFERENCES mail_peer_rooms(email, meeting_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS mail_peer_one_request ON mail_peer_requests(email, meeting_id, kind)
  WHERE kind IN ('join','pull') AND state IN ('queued','sent');
CREATE INDEX IF NOT EXISTS mail_peer_outbox ON mail_peer_requests(email, retry_at)
  WHERE state IN ('queued','sent');`;
