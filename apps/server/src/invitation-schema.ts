// Historical rows have no reliable account sequence boundary. Preserve their
// original timestamp test instead of admitting everyone at migration time.
export const invitationReviewerCutoff = `ALTER TABLE response_invitations
  ADD COLUMN IF NOT EXISTS "reviewerCutoff" BIGINT;`;

/** Durable projections of signed public messages. Private contact preferences
 * never participate in the public message or notification feeds. */
export const invitationSchema = `
CREATE TABLE IF NOT EXISTS contact_policies (
  "userId" TEXT PRIMARY KEY REFERENCES users(id), policy JSONB NOT NULL
);
CREATE TABLE IF NOT EXISTS contact_blocks (
  "userId" TEXT NOT NULL REFERENCES users(id), "blockedId" TEXT NOT NULL REFERENCES users(id),
  PRIMARY KEY ("userId","blockedId"), CHECK ("userId"<>"blockedId")
);
CREATE TABLE IF NOT EXISTS response_invitations (
  id TEXT PRIMARY KEY REFERENCES messages(id),
  "inviterId" TEXT NOT NULL REFERENCES users(id), "inviteeId" TEXT NOT NULL REFERENCES users(id),
  "questionId" TEXT NOT NULL REFERENCES messages(id), revision INTEGER NOT NULL,
  target JSONB NOT NULL, policy JSONB NOT NULL, requirement TEXT NOT NULL,
  state TEXT NOT NULL, settlement TEXT NOT NULL, outcome TEXT, amount INTEGER NOT NULL DEFAULT 0 CHECK (amount>=0),
  answer JSONB, supplement JSONB, "reviewStartsAt" TEXT,
  "createdAt" TEXT NOT NULL, "dueAt" TEXT, position BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  UNIQUE("questionId",revision,"inviteeId"), CHECK ("inviterId"<>"inviteeId")
);
CREATE INDEX IF NOT EXISTS response_received ON response_invitations("inviteeId",position DESC);
CREATE INDEX IF NOT EXISTS response_sent ON response_invitations("inviterId",position DESC);
CREATE INDEX IF NOT EXISTS response_rate ON response_invitations("inviterId","createdAt");
CREATE INDEX IF NOT EXISTS response_question ON response_invitations("questionId",position DESC);
CREATE INDEX IF NOT EXISTS response_due ON response_invitations("dueAt") WHERE "dueAt" IS NOT NULL;
CREATE INDEX IF NOT EXISTS response_disputes ON response_invitations(position DESC) WHERE settlement='disputed';
CREATE TABLE IF NOT EXISTS invitation_contributions (
  "invitationId" TEXT NOT NULL REFERENCES response_invitations(id),
  "userId" TEXT NOT NULL REFERENCES users(id), amount INTEGER NOT NULL CHECK (amount>=0),
  confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY ("invitationId","userId")
);
CREATE INDEX IF NOT EXISTS invitation_contributor ON invitation_contributions("userId","invitationId");
CREATE TABLE IF NOT EXISTS invitation_events (
  id TEXT PRIMARY KEY REFERENCES messages(id), "invitationId" TEXT NOT NULL REFERENCES response_invitations(id),
  "actorId" TEXT NOT NULL, action TEXT NOT NULL, "createdAt" TEXT NOT NULL,
  vote TEXT CHECK (vote IN ('pay','refund')), counted BOOLEAN, amount INTEGER, delivered BOOLEAN NOT NULL DEFAULT FALSE,
  position BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE
);
CREATE INDEX IF NOT EXISTS invitation_timeline ON invitation_events("invitationId",position);
CREATE UNIQUE INDEX IF NOT EXISTS invitation_single_dispute ON invitation_events("invitationId") WHERE action='invite-dispute';
CREATE UNIQUE INDEX IF NOT EXISTS invitation_single_vote ON invitation_events("invitationId","actorId") WHERE vote IS NOT NULL;
`;

// V2 is opt-in on the signed invitation. Leave all V1 amounts, timestamps
// and adjudications (including annotated multi-question V1 messages) intact.
export const invitationRewardSchema = `
ALTER TABLE response_invitations ADD COLUMN IF NOT EXISTS "rewardCount" SMALLINT CHECK ("rewardCount" BETWEEN 2 AND 12);
ALTER TABLE invitation_events ADD COLUMN IF NOT EXISTS "perItem" BOOLEAN NOT NULL DEFAULT FALSE;
DROP INDEX IF EXISTS invitation_single_dispute;
DROP INDEX IF EXISTS invitation_single_vote;
CREATE UNIQUE INDEX invitation_single_dispute ON invitation_events("invitationId")
  WHERE action='invite-dispute' AND NOT "perItem";
CREATE UNIQUE INDEX invitation_single_vote ON invitation_events("invitationId","actorId")
  WHERE vote IS NOT NULL AND NOT "perItem";

CREATE TABLE IF NOT EXISTS invitation_reward_items (
  "invitationId" TEXT NOT NULL REFERENCES response_invitations(id),
  number SMALLINT NOT NULL CHECK (number BETWEEN 1 AND 12),
  amount INTEGER NOT NULL DEFAULT 0 CHECK (amount>=0),
  settlement TEXT NOT NULL DEFAULT 'locked' CHECK (settlement IN ('locked','pending','disputed','paid','refunded')),
  answer JSONB, supplement JSONB, "objectionId" TEXT REFERENCES messages(id),
  "reviewStartsAt" TEXT, "dueAt" TEXT, outcome TEXT, "closeId" TEXT REFERENCES messages(id),
  PRIMARY KEY ("invitationId",number),
  CHECK (("closeId" IS NOT NULL)=(settlement IN ('paid','refunded'))),
  CHECK (("closeId" IS NULL)=(outcome IS NULL)),
  CHECK ("closeId" IS NULL OR "dueAt" IS NULL),
  CHECK (settlement NOT IN ('pending','disputed','paid') OR answer IS NOT NULL),
  CHECK (settlement<>'disputed' OR ("objectionId" IS NOT NULL AND "reviewStartsAt" IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS invitation_reward_shares (
  "invitationId" TEXT NOT NULL, number SMALLINT NOT NULL, "userId" TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount>0), confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY ("invitationId",number,"userId"),
  FOREIGN KEY ("invitationId",number) REFERENCES invitation_reward_items("invitationId",number),
  FOREIGN KEY ("invitationId","userId") REFERENCES invitation_contributions("invitationId","userId")
);
CREATE INDEX IF NOT EXISTS reward_share_owner ON invitation_reward_shares("userId","invitationId");
CREATE TABLE IF NOT EXISTS invitation_reward_votes (
  "invitationId" TEXT NOT NULL, number SMALLINT NOT NULL, "actorId" TEXT NOT NULL REFERENCES users(id),
  "eventId" TEXT NOT NULL REFERENCES invitation_events(id), counted BOOLEAN,
  PRIMARY KEY ("invitationId",number,"actorId"),
  FOREIGN KEY ("invitationId",number) REFERENCES invitation_reward_items("invitationId",number)
);
`;
