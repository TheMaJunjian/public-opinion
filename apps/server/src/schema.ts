import {querySchema} from './query-schema.js';
import {invitationReviewerCutoff,invitationRewardSchema,invitationSchema} from './invitation-schema.js';
import {readingStateSchema} from './reading-state.js';
import {usagePointsSchema} from './usage-points.js';
import {notificationSchema} from './notification-schema.js';
import {accessSchema, agreementSchema} from './access-schema.js';
import {moderationSchema} from './moderation-schema.js';
import {ledgerOperationSchema} from './ledger-operation-schema.js';
import {feedSchema,recommendedMembershipSchema} from './feed-schema.js';
import {douyinSchema} from './douyin-schema.js';
import {feishuInitializationSchema} from './feishu-initialization-schema.js';
import {mailMeetingSchema,mailExchangeSchema} from './mail-meeting-schema.js';
import {gitArchiveSchema,gitLiveSchema} from './git-live-schema.js';
/** Fresh PostgreSQL schema with explicit insertion positions. */
export const schemaSql = `
${notificationSchema}
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS rule_versions(version INTEGER PRIMARY KEY,body TEXT NOT NULL,"authorizationId" TEXT,"createdAt" TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,name TEXT UNIQUE NOT NULL,password TEXT NOT NULL,founder INTEGER NOT NULL,"createdAt" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,position BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE);
CREATE UNIQUE INDEX IF NOT EXISTS users_name_folded ON users(lower(name));
CREATE TABLE IF NOT EXISTS accounts("userId" TEXT PRIMARY KEY,available BIGINT NOT NULL,locked BIGINT NOT NULL CHECK(locked >= 0),earned BIGINT NOT NULL,spent BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,"userId" TEXT NOT NULL,csrf TEXT NOT NULL,expires BIGINT NOT NULL,"deviceId" TEXT);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);
CREATE TABLE IF NOT EXISTS signing_keys("userId" TEXT NOT NULL,"deviceId" TEXT NOT NULL,"publicKey" TEXT NOT NULL,"createdAt" TEXT NOT NULL,PRIMARY KEY("userId","deviceId"));
CREATE TABLE IF NOT EXISTS signatures("messageId" TEXT PRIMARY KEY,"userId" TEXT NOT NULL,"deviceId" TEXT NOT NULL,"publicKey" TEXT NOT NULL,payload TEXT NOT NULL,signature TEXT NOT NULL,"createdAt" TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notification_receipts("sourceId" TEXT NOT NULL,"userId" TEXT NOT NULL,"targetId" TEXT NOT NULL,PRIMARY KEY("sourceId","userId","targetId"));
CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY,"authorId" TEXT NOT NULL,"createdAt" TEXT NOT NULL,sequence BIGINT NOT NULL,body TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS message_sequence ON messages(sequence,id);
CREATE INDEX IF NOT EXISTS message_author ON messages("authorId",sequence);
CREATE TABLE IF NOT EXISTS revisions("messageId" TEXT NOT NULL,revision INTEGER NOT NULL,body TEXT NOT NULL,position BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,PRIMARY KEY("messageId",revision));
CREATE TABLE IF NOT EXISTS memberships("memberId" TEXT PRIMARY KEY,"parentId" TEXT NOT NULL,"sourceId" TEXT NOT NULL,"sourcePartId" TEXT,"bindingId" TEXT,"sourceRevision" INTEGER,position BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE);
CREATE INDEX IF NOT EXISTS members_parent ON memberships("parentId","memberId");
CREATE TABLE IF NOT EXISTS membership_actions(id TEXT PRIMARY KEY,body JSONB NOT NULL,disabled BOOLEAN NOT NULL DEFAULT FALSE,position BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE);
CREATE INDEX IF NOT EXISTS membership_action_member ON membership_actions((body->>'memberId'));
CREATE TABLE IF NOT EXISTS refs("sourceId" TEXT NOT NULL,"targetId" TEXT NOT NULL,PRIMARY KEY("sourceId","targetId"));
CREATE INDEX IF NOT EXISTS refs_target ON refs("targetId","sourceId");
CREATE TABLE IF NOT EXISTS rounds(id TEXT PRIMARY KEY,"targetKey" TEXT NOT NULL,body TEXT NOT NULL,"createdAt" TEXT NOT NULL,position BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE);
CREATE INDEX IF NOT EXISTS round_target ON rounds USING hash("targetKey");
CREATE TABLE IF NOT EXISTS bets(id TEXT PRIMARY KEY,"roundId" TEXT NOT NULL,"targetKey" TEXT NOT NULL,"userId" TEXT NOT NULL,"messageId" TEXT NOT NULL,side TEXT NOT NULL,amount BIGINT NOT NULL,position BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE);
CREATE INDEX IF NOT EXISTS bets_target ON bets USING hash("targetKey");
CREATE TABLE IF NOT EXISTS execution_stances("sourceId" TEXT NOT NULL,revision INTEGER NOT NULL,"partId" TEXT NOT NULL,target TEXT NOT NULL,side TEXT NOT NULL,PRIMARY KEY("sourceId",revision,"partId"));
CREATE TABLE IF NOT EXISTS ledger(id TEXT PRIMARY KEY,"userId" TEXT NOT NULL,"messageId" TEXT NOT NULL,amount BIGINT NOT NULL,"lockedDelta" BIGINT NOT NULL,reason TEXT NOT NULL,"createdAt" TEXT NOT NULL,"ruleVersion" INTEGER NOT NULL,"messageRevision" INTEGER NOT NULL,position BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,"balanceAfter" BIGINT);
CREATE INDEX IF NOT EXISTS ledger_user ON ledger("userId",position);
${ledgerOperationSchema}
CREATE TABLE IF NOT EXISTS changes(sequence BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS requests("userId" TEXT NOT NULL,"requestId" TEXT NOT NULL,input TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY("userId","requestId"));
CREATE TABLE IF NOT EXISTS command_requests("userId" TEXT NOT NULL,"requestId" TEXT NOT NULL,input TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY("userId","requestId"));
CREATE TABLE IF NOT EXISTS effects(key TEXT PRIMARY KEY,body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS escrows("messageId" TEXT PRIMARY KEY,"ownerId" TEXT NOT NULL,amount BIGINT NOT NULL,"recipientId" TEXT,"fulfillmentId" TEXT);
` + querySchema + readingStateSchema + usagePointsSchema + accessSchema + agreementSchema + moderationSchema + feedSchema + recommendedMembershipSchema + douyinSchema + feishuInitializationSchema + mailMeetingSchema + mailExchangeSchema + gitLiveSchema + gitArchiveSchema + invitationSchema + invitationReviewerCutoff + invitationRewardSchema
  + 'ALTER TABLE git_live_batches ALTER COLUMN digest SET NOT NULL;';
