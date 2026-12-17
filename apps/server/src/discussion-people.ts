import { defaultContactPolicy, discussionPeopleSections, invitationFragment, type DiscussionPeoplePage, type DiscussionPeopleRequest,
  type DiscussionPerson, type DiscussionResponse, type DiscussionStatement, type EarlierStance, type FeedPreview, type InvitationView, type PublicStance } from '@gonglun/core';
import { z } from 'zod';
import { contactCard } from './contact-cards.js';
import { DomainError, type Store } from './db.js';
import { edgeSql, type Edge } from './discussion-links.js';
import { visiblePreviews } from './feed.js';
import { feedContent } from './feed-index.js';
import type { InvitationRecord } from './invitation-model.js';
import { publishedInvitations } from './invitation-views.js';
import { inaccessibleReferences } from './moderation-visibility.js';
import { scanVisiblePage, type PagePosition } from './page-continuation.js';
import { original, publicEvidence, whole } from './public-stances.js';

const identifier = z.string().min(1).max(200).refine(value => !value.includes('\0'));
export const discussionPeopleQuery = z.object({
  id: identifier, revision: z.coerce.number().int().positive().max(2147483647),
  section: z.enum(discussionPeopleSections).default('all'), person: identifier.optional(),
  cursor: z.string().min(38).max(1600).regex(/^[A-Za-z0-9_-]+$/).optional(),
}).strict().refine(query => (query.section === 'replies' || query.section === 'history') === !!query.person, '请选择要查看的与会者');

function scope({ id, revision, section, person }: DiscussionPeopleRequest, viewer?: string) {
  return ['discussion-people', id, String(revision), section, person, viewer];
}

function response(edge: Pick<Edge, 'id' | 'relation' | 'invitation'>, message: FeedPreview): DiscussionResponse {
  return { ...message, relationId: edge.id, relation: edge.relation, ...(edge.invitation && { invitation: edge.invitation }) };
}

// Messages can be re-indexed long after publication. Their mutable journal
// sequence must not put an old argument ahead of a later one by the same author.
const publicReplies = `SELECT e.id,e.source,e."authorId",e.relation,e.invitation,first.position AS sequence
  FROM (${edgeSql('target')}) e JOIN revisions first ON first."messageId"=e.id AND first.revision=1`;

/** Do not link a restricted delivery even if another public action from the same person survives. */
async function visibleInvitationLinks(store: Store, viewer: string | undefined, id: string,
  replies: DiscussionResponse[], people = new Map<string, DiscussionPerson>()) {
  const ids = new Set([
    ...people.keys(),
    ...replies.flatMap(reply => reply.invitation ? [reply.invitation.id] : []),
  ]);
  if (!ids.size) return;
  const records = await store.db.prepare('SELECT * FROM response_invitations WHERE id=ANY($1::text[]) AND "questionId"=$2')
    .all<InvitationRecord>([...ids], id);
  const visible = new Set<string>();
  for (const { item } of await publishedInvitations(store, viewer, records, id)) {
    if (!item) continue;
    visible.add(item.id);
    const person = people.get(item.id);
    if (!person) continue;
    const { state, settlement, amount, policy, requirement } = item;
    person.invitation = { id: item.id, state, settlement, amount, policy, requirement, itemProgress: item.itemProgress,
      ...(item.rewards && { rewards: item.rewards }),
      fragment: invitationFragment(item.question) };
  }
  for (const reply of replies) if (reply.invitation && !visible.has(reply.invitation.id)) delete reply.invitation;
}

async function byPerson(store: Store, viewer: string | undefined, query: DiscussionPeopleRequest) {
  const { id, username } = await contactCard(store, viewer, query.person!);
  const page = await scanVisiblePage<DiscussionResponse>(scope(query, viewer), query.cursor, async (before, limit) => {
    const rows = await store.db.prepare(`SELECT e.* FROM (${publicReplies}) e
      WHERE e."authorId"=$2 AND (e.sequence,e.id)<($3,$4)
      ORDER BY e.sequence DESC,e.id DESC LIMIT $5`).all<Edge>([query.id], id, before.sequence, before.id, limit);
    const { previews, blocked } = await visiblePreviews(store, viewer, rows.map(r => r.source), rows.map(r => r.id), 'published');
    return rows.map(edge => {
      const message = previews.get(edge.source);
      return { sequence: edge.sequence, id: edge.id, item: message && !blocked.has(edge.id) ? response(edge, message) : undefined };
    });
  });
  await visibleInvitationLinks(store, viewer, query.id, page.items);
  return { ...page, person: { id, username } };
}

// A newer statement on a corrected reading must also supersede the older one.
// Apply the original-reading test only AFTER choosing one action per account.
const latest = `SELECT s.*,m."createdAt" FROM (
  SELECT DISTINCT ON ("authorId") * FROM display_stances d
  WHERE d."targetId"=$2 AND d."targetRevision"=$3 AND ${whole('d')}
  ORDER BY "authorId",sequence DESC,"sourceId" DESC
) s JOIN messages m ON m.id=s."sourceId" WHERE ${original('s')}`;

/** A person's public record on this exact edition. The reason must be linked
 * by the same signed action at execution time, never by a nearby reply. */
async function statementHistory(store: Store, viewer: string | undefined, query: DiscussionPeopleRequest) {
  const { id, username } = await contactCard(store, viewer, query.person!);
  const page = await scanVisiblePage<DiscussionStatement>(scope(query, viewer), query.cursor, async (before, limit) => {
    type Row = PublicStance & { sequence: number; current: boolean; points: number | null };
    const rows = await store.db.prepare(`WITH actions AS (
        SELECT s."sourceId",s.side,s.sequence,s."targetKey",m."createdAt",
          s."sourceId"=(SELECT "sourceId" FROM (${latest}) l WHERE l."authorId"=$1) AS current
        FROM display_stances s JOIN messages m ON m.id=s."sourceId"
        WHERE s."authorId"=$1 AND s."targetId"=$2 AND s."targetRevision"=$3 AND ${whole('s')} AND ${original('s')}
          AND (s.sequence,s."sourceId")<($4,$5)
        ORDER BY s.sequence DESC,s."sourceId" DESC LIMIT $6
      ) SELECT a.*, (SELECT SUM(b.amount) FROM bets b WHERE b."targetKey"=a."targetKey" AND b."userId"=$1
        AND b."messageId"=a."sourceId" AND b.side=a.side) AS points
      FROM actions a ORDER BY a.sequence DESC,a."sourceId" DESC`)
      .all<Row>(id, query.id, query.revision, before.sequence, before.id, limit);
    if (!rows.length) return [];
    const proof = rows.map(row => row.sourceId);
    // Do not cite a new link added by an edit as the reason for an old position.
    const links = await store.db.prepare(`SELECT * FROM (${edgeSql('relation')}) r
      WHERE r.revision=1 AND r.target=$2 AND r."authorId"=$3 AND r.relation IN ('agree','disagree')`)
      .all<Edge>(proof, query.id, id);
    const byAction = new Map(links.map(link => [link.id, link]));
    const { previews, visible } = await publicEvidence(store, viewer, links.map(link => link.source), proof);
    return rows.map(({ sequence, sourceId, side, createdAt, points, current }) => {
      const edge = byAction.get(sourceId);
      const message = edge && previews.get(edge.source);
      const reason = edge && message && edge.relation === (side === 'pro' ? 'agree' : 'disagree')
        ? response(edge, message) : undefined;
      const item = visible(sourceId) ? { sourceId, side, createdAt, current: !!current,
        ...(points != null && { points: Number(points) }), reason } : undefined;
      return { sequence, id: sourceId, item };
    });
  });
  return { ...page, person: { id, username } };
}

type PersonRow = PagePosition & {
  username: string; policy: DiscussionPerson['policy'] | null; invitationId: string | null;
  sourceId: string | null; side: PublicStance['side']; createdAt: string;
  replyId: string | null; step: number; source: string; relation: Edge['relation']; invitation: Edge['invitation'];
};

async function directory(store: Store, viewer: string | undefined, query: DiscussionPeopleRequest, authorId: string) {
  const { section, id, revision } = query;
  const invited = new Map<string, DiscussionPerson>();
  const page = await scanVisiblePage<DiscussionPerson>(scope(query, viewer), query.cursor, async (before, limit) => {
    // Replies are consecutive within an account. When the newest reply is hidden
    // keep looking for a visible one, even across a scan or page boundary. Once
    // shown, skip the rest of that account. No private evidence enters the URL.
    const [actor, step, link] = before.id ? JSON.parse(before.id) as [string, number?, string?] : [''];
    const rows = await store.db.prepare(`WITH replies AS MATERIALIZED (${publicReplies}),
      stances AS MATERIALIZED (${latest}), actors AS (
        SELECT "authorId",MAX(sequence) AS sequence FROM (
          SELECT t."authorId",v.position AS sequence FROM feed_entries t
            JOIN revisions v ON v."messageId"=t.id AND v.revision=t.revision WHERE t.id=$2
          UNION ALL SELECT "authorId",sequence FROM replies
          UNION ALL SELECT s."authorId",v.position FROM stances s
            JOIN revisions v ON v."messageId"=s."sourceId" AND v.revision=1
        ) sources GROUP BY "authorId"
      )
      SELECT a.sequence,u.id,u.name AS username,s."sourceId",s.side,s."createdAt",
        r.id AS "replyId",r.sequence AS step,r.source,r.relation,r.invitation,
        p.policy,i.id AS "invitationId"
      FROM actors a JOIN users u ON u.id=a."authorId"
      LEFT JOIN replies r ON r."authorId"=u.id LEFT JOIN stances s ON s."authorId"=u.id
      LEFT JOIN contact_policies p ON p."userId"=u.id
      LEFT JOIN response_invitations i ON i."questionId"=$2 AND i.revision=$3 AND i."inviteeId"=u.id
      WHERE u.id<>'system' AND NOT EXISTS(SELECT 1 FROM disabled_accounts d WHERE d."userId"=u.id)
        AND ((a.sequence,u.id)<($4,$5) OR ((a.sequence,u.id)=($4,$5) AND (r.sequence,r.id)<($6,$7)))
        ${section === 'responded' ? 'AND r.id IS NOT NULL' : ''}
        ${section === 'pro' || section === 'con' ? 'AND s.side=$9' : ''}
      ORDER BY a.sequence DESC,u.id DESC,r.sequence DESC,r.id DESC LIMIT $8`).all<PersonRow>(
      [id], id, revision, before.sequence, actor, step ?? -1, link ?? '', limit + 1,
      ...(section === 'pro' || section === 'con' ? [section] : []));
    const { previews, blocked, visible } = await publicEvidence(store, viewer,
      rows.flatMap(row => row.source ? [row.source] : []),
      rows.flatMap(row => row.sourceId ? [row.sourceId] : []),
      rows.flatMap(row => [row.replyId, row.invitationId].filter((id): id is string => !!id)));
    const shown = new Set<string>();
    return rows.slice(0, limit).map((row, index) => {
      const position = { sequence: row.sequence, id: JSON.stringify([row.id]) };
      if (shown.has(row.id)) return position;
      const author = row.id === authorId;
      const stance = row.sourceId && visible(row.sourceId)
        ? { sourceId: row.sourceId, side: row.side, createdAt: row.createdAt } : undefined;
      if ((section === 'pro' || section === 'con') && !stance) return position;
      const message = row.replyId && !blocked.has(row.replyId) && previews.get(row.source);
      if (!message && rows[index + 1]?.id === row.id) {
        return { sequence: row.sequence, id: JSON.stringify([row.id, row.step, row.replyId]) };
      }
      if (!message && (section === 'responded' || !author && !stance)) return position;
      shown.add(row.id);
      const item: DiscussionPerson = {
        person: { id: row.id, username: row.username }, author, policy: row.policy ?? defaultContactPolicy, stance,
        response: message ? response({ id: row.replyId!, relation: row.relation, invitation: row.invitation }, message) : undefined,
      };
      if (row.invitationId && !blocked.has(row.invitationId)) invited.set(row.invitationId, item);
      return { ...position, item };
    });
  });
  await visibleInvitationLinks(store, viewer, id, page.items.flatMap(row => row.response ? [row.response] : []), invited);
  return page;
}

/** Select at most two decisions, before filtering for visibility. A later
 * edit never transfers a decision to the new wording or revives a hidden one. */
async function myStances(store: Store, viewer: string, id: string, revision: number) {
  const rows = await store.db.prepare(`SELECT s."sourceId",s.side,m."createdAt",s."targetRevision" AS edition
    FROM (SELECT DISTINCT ON ("targetRevision"=$3) * FROM display_stances d
      WHERE d."authorId"=$1 AND d."targetId"=$2 AND d."targetRevision"<=$3 AND ${whole('d')}
      ORDER BY ("targetRevision"=$3), "targetRevision" DESC, sequence DESC,"sourceId" DESC
    ) s JOIN messages m ON m.id=s."sourceId" WHERE ${original('s')}`)
    .all<PublicStance & { edition: number }>(viewer, id, revision);
  const result: { stance?: PublicStance; earlier?: EarlierStance } = {};
  if (!rows.length) return result;
  const { visible } = await publicEvidence(store, viewer, [], rows.map(row => row.sourceId));
  for (const { edition, ...stance } of rows) {
    if (!visible(stance.sourceId)) continue;
    if (edition === revision) {
      result.stance = stance;
      continue;
    }
    if ((await inaccessibleReferences(store, [{ id, revision: edition }], undefined)).size) continue;
    const content = feedContent(await store.message(id, edition))?.content;
    if (content) result.earlier = { ...stance, revision: edition, content };
  }
  return result;
}

async function relatedInvitations(store: Store, viewer: string | undefined, query: DiscussionPeopleRequest) {
  const mine = query.section === 'mine';
  return scanVisiblePage<InvitationView>(scope(query, viewer), query.cursor, async (before, limit) => {
    // Funding proposals have not reached the recipient. Only include them for
    // their initiator and backers until the actual invitation has been delivered.
    const rows = await store.db.prepare(`SELECT i.* FROM response_invitations i
      WHERE i."questionId"=$1 AND i.revision=$2 AND i.position<$3
      ${mine ? `AND ((i."inviteeId"=$5 AND i.state NOT IN ('funding','unfunded')) OR EXISTS(
        SELECT 1 FROM invitation_contributions c WHERE c."invitationId"=i.id AND c."userId"=$5))` : ''}
      ORDER BY i.position DESC LIMIT $4`).all<InvitationRecord>(
      query.id, query.revision, before.sequence, limit, ...(mine ? [viewer] : []));
    return publishedInvitations(store, viewer, rows, query.id);
  });
}

export async function discussionPeople(store: Store, viewer: string | undefined,
  query: DiscussionPeopleRequest): Promise<DiscussionPeoplePage> {
  const { id, revision, section } = query;
  if (section === 'mine' && !viewer) throw new DomainError('请先登录', 401);
  const subject = (await visiblePreviews(store, viewer, [id], [], 'direct')).previews.get(id);
  if (!subject || (await inaccessibleReferences(store, [{ id, revision: subject.revision }], undefined)).size)
    throw new DomainError('这条讨论暂时无法公开查看', 404);
  if (subject.revision !== revision) throw new DomainError('原文版本已变化，请刷新讨论', 409);
  if (section === 'history') return { kind: 'history', ...await statementHistory(store, viewer, query) };
  if (section === 'replies') return { kind: 'replies', ...await byPerson(store, viewer, query) };
  if (section === 'invitations') return { kind: 'invitations', ...await relatedInvitations(store, viewer, query) };
  if (section === 'mine' && viewer) {
    const personal = await myStances(store, viewer, id, revision);
    // Notification preferences are scoped to the account and the message, across revisions.
    const preference = await store.db.prepare('SELECT muted FROM notification_preferences WHERE "userId"=$1 AND "targetId"=$2')
      .get<{ muted: boolean }>(viewer, id);
    return { kind: 'mine', muted: !!preference?.muted, ...personal,
      ...await relatedInvitations(store, viewer, query) };
  }
  return { kind: 'people', ...await directory(store, viewer, query, subject.author.id) };
}
