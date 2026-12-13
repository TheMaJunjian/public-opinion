import { discussionFilters, referenceKey, type DiscussionBalance, type DiscussionFilter, type DiscussionLink, type DiscussionPage, type DiscussionParent,
  type DiscussionResponse, type FeedPage, type FeedPreview, type Reference, type Round } from '@gonglun/core';
import { z } from 'zod';
import { DomainError, type Store } from './db.js';
import { primaryRelationSql, isReviewDiscussionSql } from './display-dependencies.js';
import { visiblePreviews } from './feed.js';
import { feedContent } from './feed-index.js';
import { valueSubjects } from './value-subjects.js';

const identifier = z.string().min(1).max(200);
export const publicFeedQuery = z.object({
  limit: z.coerce.number().int().min(1).max(30).default(20), cursor: z.string().max(1000).optional(),
}).strict();
const responseFilter = z.enum(discussionFilters).default('all');
export const discussionQuery = publicFeedQuery.extend({ id: identifier, filter: responseFilter });
const cursorSchema = z.object({ subject: identifier, filter: responseFilter, revision: z.number().int().positive(),
  sequence: z.number().int().nonnegative().safe(), id: identifier }).strict();

interface Edge { id: string; sequence: number; source: string; target: string; relation: DiscussionLink }

// refs indexes both ends. Only a source author's explicit, unambiguous link
// between current whole messages may turn a standalone feed card into a reply.
// Partial quotes, historical versions and review threads stay in the workbench.
function edgeSql(direction: 'source' | 'target') {
  return `WITH links AS MATERIALIZED (
    SELECT r."targetId" AS anchor,m.id,m."authorId",m.sequence,m.body,${primaryRelationSql('m')} AS action
    FROM refs r JOIN messages m ON m.id=r."sourceId"
    WHERE r."targetId"=ANY($1::text[]) AND m."authorId"<>'system'
      AND EXISTS(SELECT 1 FROM refs other WHERE other."sourceId"=m.id AND other."targetId"<>r."targetId")
      AND NOT ${isReviewDiscussionSql('m')}
  )
  SELECT l.id,l.sequence,s.id AS source,t.id AS target,
    CASE WHEN l.action->>'relation'='reply' AND s."authorId"=t."authorId" AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(l.body::jsonb->'parts') p
      WHERE p->>'type'='data' AND p #>> '{value,discussionNote}'='recap'
    ) THEN 'recap' ELSE l.action->>'relation' END AS relation
  FROM links l
  CROSS JOIN LATERAL (SELECT l.action #> '{roles,source,0,reference}' AS src,
                             l.action #> '{roles,target,0,reference}' AS dst) a
  JOIN feed_entries s ON s.id=a.src->>'messageId' AND s."authorId"=l."authorId"
  JOIN feed_entries t ON t.id=a.dst->>'messageId' AND t.id<>s.id
  WHERE l.anchor=${direction === 'source' ? 's' : 't'}.id
    AND l.action->>'relation' IN ('reply','reference','annotation','agree','disagree')
    AND jsonb_array_length(l.action #> '{roles,source}')=1 AND jsonb_array_length(l.action #> '{roles,target}')=1
    AND (a.src->>'revision' IS NULL OR a.src->>'revision'=s.revision::text)
    AND (a.dst->>'revision' IS NULL OR a.dst->>'revision'=t.revision::text)
    AND NOT (a.src ?| array['partId','memberId','range','path'] OR a.dst ?| array['partId','memberId','range','path'])
    AND COALESCE(a.src #>> '{context,kind}','MESSAGE')='MESSAGE'
    AND COALESCE(a.dst #>> '{context,kind}','MESSAGE')='MESSAGE'
    AND COALESCE(a.src #> '{context,version,corrections}','[]'::jsonb)='[]'::jsonb
    AND COALESCE(a.dst #> '{context,version,corrections}','[]'::jsonb)='[]'::jsonb`;
}

async function parentsFor(store: Store, viewer: string | undefined, ids: string[], suppressed?: Set<string>) {
  const result = new Map<string, DiscussionParent>();
  if (!ids.length) return result;
  // Choose the first authored link deterministically. Never infer a parent
  // from the writer's stance on a separate message or from posting times.
  const links = await store.db.prepare(`SELECT DISTINCT ON (source) * FROM (${edgeSql('source')}) links
    ORDER BY source,sequence,id`).all<Edge>(ids);
  if (!links.length) return result;
  const { previews, blocked, hidden } = await visiblePreviews(store, viewer, links.map(link => link.target), links.map(link => link.id));
  for (const link of links) {
    if (hidden.has(link.target) && !blocked.has(link.id)) suppressed?.add(link.source);
    const message = previews.get(link.target);
    if (message && !blocked.has(link.id)) result.set(link.source, { message, relation: link.relation });
  }
  return result;
}

/** One batch over indexed contract keys, without loading voters or full round receipts. */
async function feedStances(store: Store, messages: FeedPreview[]) {
  const addresses = new Map(messages.map(row => [row.id, referenceKey({ messageId: row.id, revision: row.revision })]));
  const totals = new Map<string, NonNullable<FeedPreview['stance']>>();
  if (!addresses.size) return totals;
  const summaries = await store.db.prepare(`SELECT s.id, r.body->>'status' AS status,r.body->>'result' AS result,
    r.body->>'pro' AS pro,r.body->>'con' AS con, counts.supporters,counts.opponents
    FROM unnest($1::text[], $2::text[]) AS s(id, key)
    JOIN LATERAL (SELECT body::jsonb AS body FROM rounds WHERE "targetKey"=s.key
      AND COALESCE(body::jsonb->>'settlementType','TRUTH')='TRUTH' ORDER BY position DESC LIMIT 1) r ON true
    JOIN LATERAL (SELECT count(DISTINCT "userId") FILTER (WHERE side='pro') AS supporters,
      count(DISTINCT "userId") FILTER (WHERE side='con') AS opponents FROM bets WHERE "targetKey"=s.key) counts ON true`)
    .all([...addresses.keys()], [...addresses.values()]);
  for (const row of summaries) totals.set(row.id, {
    status: row.status, result: row.result, pro: { people: Number(row.supporters), points: Number(row.pro) },
    con: { people: Number(row.opponents), points: Number(row.con) },
  });
  return totals;
}

export async function withDiscussionParents(store: Store, viewer: string | undefined, page: FeedPage): Promise<FeedPage> {
  const suppressed = new Set<string>();
  const parents = await parentsFor(store, viewer, page.items.map(item => item.id), suppressed);
  const items = page.items.filter(item => !suppressed.has(item.id));
  const stances = await feedStances(store, items.map(item => parents.get(item.id)?.message ?? item));
  function annotated<T extends FeedPreview>(message: T) {
    const stance = stances.get(message.id);
    return stance ? { ...message, stance } : message;
  }
  return { ...page, items: items.map(item => {
    const parent = parents.get(item.id);
    return parent ? { ...item, inReplyTo: { ...parent, message: annotated(parent.message) } } : annotated(item);
  }) };
}

async function replies(store: Store, viewer: string | undefined, subject: string, revision: number,
  filter: DiscussionFilter, limit: number, token?: string) {
  let cursor = { subject, revision, filter, sequence: Number.MAX_SAFE_INTEGER, id: '' };
  if (token) {
    try { cursor = cursorSchema.parse(JSON.parse(Buffer.from(token, 'base64url').toString('utf8'))); }
    catch { throw new DomainError('回复分页游标无效'); }
    if (cursor.subject !== subject || cursor.revision !== revision) throw new DomainError('原文版本已变化，请刷新讨论', 409);
    if (cursor.filter !== filter) throw new DomainError('回应的筛选条件已变化，请刷新讨论', 409);
  }
  // Select by the verified link, not by a later vote or by keywords in the source text.
  const kinds = filter === 'all' ? null : filter === 'evidence' ? ['reference', 'annotation'] : [filter];
  const responses: DiscussionResponse[] = [];
  let more = false;
  for (let pass = 0; pass < 4; pass++) {
    const rows = await store.db.prepare(`SELECT * FROM (${edgeSql('target')}) edges
      WHERE (sequence,id)<($2,$3) AND ($4::text[] IS NULL OR relation=ANY($4))
      ORDER BY sequence DESC,id DESC LIMIT 60`).all<Edge>([subject], cursor.sequence, cursor.id, kinds);
    const { previews, blocked } = await visiblePreviews(store, viewer, rows.map(row => row.source), rows.map(row => row.id));
    more = rows.length === 60;
    for (const [index, row] of rows.entries()) {
      cursor = { subject, revision, filter, sequence: row.sequence, id: row.id };
      const source = previews.get(row.source);
      if (source && !blocked.has(row.id)) responses.push({ ...source, relationId: row.id, relation: row.relation });
      if (responses.length === limit) { more ||= index < rows.length - 1; break; }
    }
    if (responses.length === limit || !more) break;
  }
  return { responses, nextCursor: more ? Buffer.from(JSON.stringify(cursor)).toString('base64url') : null };
}

/** Use the ledger's exact key. Different revisions, parts and the separate
 * value claim must never contribute to the whole-message stance comparison. */
async function balance(store: Store, keys: string[], dimension: 'TRUTH' | 'VALUE'): Promise<DiscussionBalance | null> {
  if (!keys.length) return null;
  const latest = await store.db.prepare(`SELECT "targetKey",body::jsonb->>'status' AS status,body::jsonb->>'result' AS result,
      body::jsonb->>'endsAt' AS "endsAt",body::jsonb->>'pro' AS pro,body::jsonb->>'con' AS con FROM rounds
    WHERE "targetKey"=ANY($1::text[]) AND COALESCE(body::jsonb->>'settlementType','TRUTH')=$2 ORDER BY position DESC LIMIT 1`)
    .get<Pick<Round, 'status' | 'result' | 'endsAt'> & { targetKey: string; pro: string; con: string }>(keys, dimension);
  if (!latest) return null;
  const rows = await store.db.prepare(`WITH people AS (
      SELECT "userId", SUM(amount) FILTER (WHERE side='pro') AS pro, SUM(amount) FILTER (WHERE side='con') AS con
      FROM bets WHERE "targetKey"=$1 GROUP BY "userId"
    ), ranked AS (
      SELECT *, count(*) OVER () AS total,count(pro) OVER () AS supporters,count(con) OVER () AS opponents,
        row_number() OVER (ORDER BY pro DESC NULLS LAST,"userId") AS a,
        row_number() OVER (ORDER BY con DESC NULLS LAST,"userId") AS b FROM people
    ) SELECT r.*,u.name FROM ranked r LEFT JOIN users u ON u.id=r."userId" WHERE a<=12 OR b<=12`)
    .all(latest.targetKey);
  const side = (key: 'pro' | 'con', rank: 'a' | 'b', count: 'supporters' | 'opponents') => ({
    points: Number(latest[key]), people: Number(rows[0]?.[count] ?? 0),
    contributors: rows.filter(row => row[key] && Number(row[rank]) <= 12)
      .sort((a, b) => Number(a[rank]) - Number(b[rank]))
      .map(row => ({ username: row.name ?? '与会者', points: Number(row[key]) })),
  });
  return { status: latest.status, endsAt: latest.endsAt, result: latest.result,
    people: Number(rows[0]?.total ?? 0), pro: side('pro', 'a', 'supporters'), con: side('con', 'b', 'opponents') };
}

async function valueKeys(store: Store, target: Reference) {
  const rows = await store.db.prepare(`SELECT DISTINCT reference FROM stake_positions
    WHERE "subjectId"=$1 AND "settlementType"='VALUE' AND reference IS NOT NULL`).all<{ reference: Reference }>(target.messageId);
  const claims = await valueSubjects(store, rows.map(row => row.reference));
  return [...claims].filter(([, subject]) => referenceKey(subject) === referenceKey(target)).map(([key]) => key);
}

export async function readDiscussion(store: Store, viewer: string | undefined, query: z.infer<typeof discussionQuery>): Promise<DiscussionPage> {
  const { id, limit, cursor, filter } = query;
  const { previews } = await visiblePreviews(store, viewer, [id], [], 'direct');
  const preview = previews.get(id);
  const readable = preview && feedContent(await store.message(id));
  if (!preview || !readable) throw new DomainError('这条内容暂时无法在讨论页查看', 404);
  const target = { messageId: id, revision: preview.revision };
  const inReplyTo = (await parentsFor(store, viewer, [id])).get(id);
  const window = await replies(store, viewer, id, preview.revision, filter, limit, cursor);
  const canUseWindow = !cursor && (filter === 'all' || filter === 'recap');
  let latestRecap = canUseWindow ? window.responses.find(row => row.relation === 'recap') : undefined;
  if (!canUseWindow || filter === 'all' && window.nextCursor && !latestRecap) {
    // Apply the same relation, revision and visibility checks to the recap as to the timeline.
    latestRecap = (await replies(store, viewer, id, preview.revision, 'recap', 1)).responses[0];
  }
  return { message: { ...preview, content: readable.content }, ...(inReplyTo && { inReplyTo }),
    ...window, ...(latestRecap && { latestRecap }),
    stance: await balance(store, [referenceKey(target)], 'TRUTH'),
    value: await balance(store, await valueKeys(store, target), 'VALUE') };
}
