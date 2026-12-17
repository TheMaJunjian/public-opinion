import { discussionFilters, referenceKey, type DiscussionBalance, type DiscussionFilter, type DiscussionPage, type DiscussionParent,
  type DiscussionResponse, type FeedPage, type FeedPreview, type NotificationPage, type Reference, type Round } from '@gonglun/core';
import { z } from 'zod';
import { DomainError, type Store } from './db.js';
import { edgeSql, type Edge } from './discussion-links.js';
import { visiblePreviews } from './feed.js';
import { feedContent } from './feed-index.js';
import { inaccessibleReferences } from './moderation-visibility.js';
import { valueSubjects } from './value-subjects.js';
import { boundedExcerpt } from './excerpt.js';

const identifier = z.string().min(1).max(200);
export const publicFeedQuery = z.object({
  limit: z.coerce.number().int().min(1).max(30).default(20), cursor: z.string().max(1000).optional(),
}).strict();
const responseFilter = z.enum(discussionFilters).default('all');
export const discussionQuery = publicFeedQuery.extend({ id: identifier, filter: responseFilter });
const cursorSchema = z.object({ subject: identifier, filter: responseFilter, revision: z.number().int().positive(),
  sequence: z.number().int().nonnegative().safe(), id: identifier }).strict();

export async function parentsFor(store: Store, viewer: string | undefined, ids: string[], published = false) {
  const result = { parents: new Map<string, DiscussionParent>(), links: new Map<string, Edge & { revision: number }>(),
    suppressed: new Set<string>(), reduced: new Set<string>() };
  if (!ids.length) return result;
  // Choose the first authored link deterministically. Never infer a parent
  // from the writer's stance on a separate message or from posting times.
  const links = await store.db.prepare(`SELECT DISTINCT ON (source) * FROM (${edgeSql('source')}) links
    ORDER BY source,sequence,id`).all<Edge & { revision: number }>(ids);
  if (!links.length) return result;
  const { previews, blocked, hidden, reduced } = await visiblePreviews(store, viewer, links.map(link => link.target), links.map(link => link.id),
    published ? 'published' : 'preview');
  for (const link of links) {
    if (blocked.has(link.id)) continue;
    if (hidden.has(link.target)) result.suppressed.add(link.source);
    if (reduced.has(link.target)) result.reduced.add(link.source);
    const message = previews.get(link.target);
    if (message) {
      result.parents.set(link.source, { message, relation: link.relation, ...(link.invitation && { invitation: link.invitation }) });
      result.links.set(link.source, link);
    }
  }
  return result;
}

/** A notification points at the relation, whose text can be empty. Only offer
 * the reader when it will actually show this edge and both current endpoints.
 * Do the work for the open inbox page, never on badge refresh or publication. */
export async function withNotificationReplies(store: Store, viewer: string, page: NotificationPage): Promise<NotificationPage> {
  const candidates = page.items.filter(item => (item.category === 'direct' || item.category === 'following') &&
    ['reply', 'reference', 'annotation', 'agree', 'disagree'].includes(item.kind) && !item.roundId && !item.reviewTarget);
  if (!candidates.length) return page;
  const edges = await store.db.prepare(edgeSql('relation')).all<Edge & { revision: number }>(candidates.map(item => item.sourceId));
  if (!edges.length) return page;
  const byId = new Map(edges.map(edge => [edge.id, edge]));
  const ids = [...new Set(edges.map(edge => edge.source))];
  const context = await parentsFor(store, viewer, ids, true);
  const { previews } = await visiblePreviews(store, viewer, ids, [], 'published');
  for (const item of candidates) {
    const edge = byId.get(item.sourceId);
    if (!edge || edge.revision !== item.sourceRevision || edge.target !== item.targetId ||
        (edge.relation === 'recap' ? 'reply' : edge.relation) !== item.kind ||
        context.links.get(edge.source)?.id !== edge.id) continue;
    const answer = previews.get(edge.source), parent = context.parents.get(edge.source)?.message;
    if (!answer || answer.author.id !== item.actorId || !parent || parent.id !== item.targetExcerptReference?.messageId ||
        parent.revision !== item.targetExcerptReference.revision) continue;
    item.excerpt = boundedExcerpt(answer.excerpt.replace(/\s+/g, ' '), 180);
    item.excerptReference = { messageId: answer.id, revision: answer.revision };
    item.discussionReply = { id: answer.id, revision: answer.revision, targetRevision: parent.revision };
  }
  return page;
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
  const { parents, suppressed } = await parentsFor(store, viewer, page.items.map(item => item.id), page.mode === 'mine');
  const items = page.items.filter(item => !suppressed.has(item.id));
  const subjects = page.mode === 'following' || page.mode === 'mine' ? items : items.map(item => parents.get(item.id)?.message ?? item);
  const stances = await feedStances(store, subjects);
  function annotated<T extends FeedPreview>(message: T) {
    const stance = stances.get(message.id);
    return stance ? { ...message, stance } : message;
  }
  return { ...page, items: items.map(item => {
    const parent = parents.get(item.id);
    return parent ? { ...annotated(item), inReplyTo: { ...parent, message: annotated(parent.message) } } : annotated(item);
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
      if (source && !blocked.has(row.id)) responses.push({ ...source, relationId: row.id, relation: row.relation,
        ...(row.invitation && { invitation: row.invitation }) });
      if (responses.length === limit) { more ||= index < rows.length - 1; break; }
    }
    if (responses.length === limit || !more) break;
  }
  return { responses, nextCursor: more ? Buffer.from(JSON.stringify(cursor)).toString('base64url') : null };
}

/** Use the ledger's exact key. Different revisions, parts and the separate
 * value claim must never contribute to the whole-message stance comparison. */
async function balance(store: Store, viewer: string | undefined, keys: string[], dimension: 'TRUTH' | 'VALUE'): Promise<DiscussionBalance | null> {
  if (!keys.length) return null;
  const latest = await store.db.prepare(`SELECT id,"targetKey",body::jsonb->>'previousRoundId' AS "previousRoundId",
      body::jsonb->>'status' AS status,body::jsonb->>'result' AS result,
      body::jsonb->>'endsAt' AS "endsAt",body::jsonb->>'pro' AS pro,body::jsonb->>'con' AS con FROM rounds
    WHERE "targetKey"=ANY($1::text[]) AND COALESCE(body::jsonb->>'settlementType','TRUTH')=$2 ORDER BY position DESC LIMIT 1`)
    .get<Pick<Round, 'id' | 'previousRoundId' | 'status' | 'result' | 'endsAt'> & { targetKey: string; pro: string; con: string }>(keys, dimension);
  if (!latest) return null;
  const rows = await store.db.prepare(`WITH people AS (
      SELECT "userId", SUM(amount) FILTER (WHERE side='pro') AS pro, SUM(amount) FILTER (WHERE side='con') AS con,
        SUM(amount) FILTER (WHERE "roundId"=$2) AS "currentStake"
      FROM bets WHERE "targetKey"=$1 GROUP BY "userId"
    ), ranked AS (
      SELECT *, count(*) OVER () AS total,count(pro) OVER () AS supporters,count(con) OVER () AS opponents,
        row_number() OVER (ORDER BY pro DESC NULLS LAST,"userId") AS a,
        row_number() OVER (ORDER BY con DESC NULLS LAST,"userId") AS b FROM people
    ) SELECT r.*,u.name, CASE WHEN u.id<>'system' AND NOT EXISTS (
      SELECT 1 FROM disabled_accounts d WHERE d."userId"=u.id) THEN u.id END AS "publicId"
      FROM ranked r LEFT JOIN users u ON u.id=r."userId" WHERE a<=12 OR b<=12 OR r."userId"=$3`)
    .all(latest.targetKey, latest.id, viewer ?? null);
  const own = viewer && rows.find(row => row.userId === viewer);
  const mine: DiscussionBalance['mine'] = own ? { pro: Number(own.pro ?? 0), con: Number(own.con ?? 0),
    currentStake: Number(own.currentStake ?? 0) } : undefined;
  if (mine && (latest.status === 'settled' || latest.previousRoundId)) {
    // Absence from a complete distribution means zero. An absent or partial
    // history must not look like a loss. Only the reader's share leaves SQL.
    const payouts = await store.db.prepare(`WITH history AS MATERIALIZED (
        SELECT id, body::jsonb AS data FROM rounds WHERE "targetKey"=$1 AND id=ANY($2::text[])
      ), allocations AS (
        SELECT id, (data->>'pro')::bigint + (data->>'con')::bigint AS total,
          p->>'userId' AS recipient, CASE WHEN jsonb_typeof(p->'amount')='number' THEN (p->>'amount')::numeric END AS amount
        FROM history CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(data->'payouts')='array' THEN data->'payouts' ELSE '[]'::jsonb END) p
        WHERE data->>'status'='settled' AND data->>'distributionId' IS NOT NULL
      ) SELECT id, COALESCE(SUM(amount) FILTER (WHERE recipient=$3),0) AS amount
        FROM allocations GROUP BY id,total
        HAVING count(recipient)=count(*) AND count(amount)=count(*) AND SUM(amount)=total`)
      .all<{ id: string; amount: string }>(latest.targetKey, [latest.id, latest.previousRoundId].filter(Boolean), viewer);
    for (const row of payouts) {
      if (row.id === latest.id) mine.payout = Number(row.amount);
      else if (mine.pro + mine.con > mine.currentStake) mine.priorPayout = Number(row.amount);
    }
  }
  const side = (key: 'pro' | 'con', rank: 'a' | 'b', count: 'supporters' | 'opponents') => ({
    points: Number(latest[key]), people: Number(rows[0]?.[count] ?? 0),
    contributors: rows.filter(row => row[key] && Number(row[rank]) <= 12)
      .sort((a, b) => Number(a[rank]) - Number(b[rank]))
      .map(row => ({ ...(row.publicId && { id: row.publicId }), username: row.name ?? '与会者', points: Number(row[key]) })),
  });
  return { status: latest.status, endsAt: latest.endsAt, result: latest.result,
    ...(latest.previousRoundId && { hasPreviousRound: true }), ...(mine && { mine }),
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
  const { previews, followed, reduced } = await visiblePreviews(store, viewer, [id], [], 'direct');
  const preview = previews.get(id);
  const original = preview && await store.message(id);
  const readable = original && feedContent(original);
  if (!preview || !readable) throw new DomainError('这条内容暂时无法在讨论页查看', 404);
  const target = { messageId: id, revision: preview.revision };
  const context = await parentsFor(store, viewer, [id]);
  const inReplyTo = context.parents.get(id);
  const link = context.links.get(id);
  const feedReduction = reduced.has(id) ? 'self' : reduced.size || context.reduced.has(id) ? 'context' : undefined;
  const window = await replies(store, viewer, id, preview.revision, filter, limit, cursor);
  const canUseWindow = !cursor && (filter === 'all' || filter === 'recap');
  let latestRecap = canUseWindow ? window.responses.find(row => row.relation === 'recap') : undefined;
  if (!canUseWindow || filter === 'all' && window.nextCursor && !latestRecap) {
    // Apply the same relation, revision and visibility checks to the recap as to the timeline.
    latestRecap = (await replies(store, viewer, id, preview.revision, 'recap', 1)).responses[0];
  }
  const { version, protocolFee, moderation, settlementDelayMs } = await store.rules();
  // Authors may still inspect rejected material. Check the entire dependency
  // chain anonymously before allowing its title to be used in an invitation.
  const own = viewer === preview.author.id;
  const publiclyReadable = own && (!moderation?.enabled ||
    !(await inaccessibleReferences(store, [{ id, revision: preview.revision }])).size);
  const textPart = original?.parts.find(p => p.type === 'text' && p.text === readable.content);
  return { message: { ...preview, content: readable.content, ...(textPart && { textPartId: textPart.id }) },
    ...(inReplyTo && link && { inReplyTo: { ...inReplyTo, relationId: link.id, relationRevision: link.revision } }),
    ...(own && { publiclyReadable }),
    terms: { version, protocolFee, settlementDelayMs, ...(moderation && {
      moderation: { enabled: moderation.enabled, fee: moderation.fee, deposit: moderation.deposit },
    }) },
    ...(viewer && { followState: followed.get(id) ?? 'none' }),
    ...(viewer && feedReduction && { feedReduction }),
    ...window, ...(latestRecap && { latestRecap }),
    stance: await balance(store, viewer, [referenceKey(target)], 'TRUTH'),
    value: await balance(store, viewer, await valueKeys(store, target), 'VALUE') };
}
