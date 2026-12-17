import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { FeedItem, FeedMode, FeedPage, FeedPreview, ReducedFeedPage } from '@gonglun/core';
import { DomainError, type Store } from './db.js';
import { inaccessibleMessages, withModerationViewer } from './moderation-visibility.js';
import { retiredOrganizationIds } from './retired-organizations.js';
import { recommendedAncestors } from './recommended-memberships.js';
import { FeedSessions } from './feed-sessions.js';
import { edgeSql, type Edge } from './discussion-links.js';

export const feedQuerySchema = z.object({ mode: z.enum(['recommended', 'following', 'latest', 'mine']).default('recommended'),
  limit: z.coerce.number().int().min(1).max(30).default(20), cursor: z.string().max(1000).optional() }).strict();
export const feedRefreshSchema = feedQuerySchema.omit({ cursor: true }).extend({
  limit: z.number().int().min(1).max(400).default(20), retain: z.array(z.string().min(1).max(200)).max(400).default([]),
  versions: z.array(z.string().regex(/^[A-Za-z0-9_-]{16}$/)).max(400).optional(),
});
export const feedHiddenSchema = z.object({ messageId: z.string().min(1).max(200), hidden: z.boolean() }).strict();
type Query = z.infer<typeof feedQuerySchema> & { retain?: string[]; versions?: string[] };
interface Entry extends FeedPreview { authorId: string; sequence: number; groupId: string }
interface Signals {
  followed: Map<string, 'direct' | 'inherited'>;
  related: Set<string>; hidden: Set<string>; reduced: Set<string>; read: Set<string>;
  ancestors: Map<string, string[]>;
}
interface Group { id: string; score: number; sequence: number; authorId: string }
const sessions = new WeakMap<Store,FeedSessions>();
const CANDIDATES = 180;

const select = `SELECT e.*,COALESCE(mm."parentId",e."contextId",e.id) AS "groupId",COALESCE(u.name,'与会者') AS username,
  EXISTS(SELECT 1 FROM feed_corrections c WHERE c."targetId"=e.id) AS "hasCorrections",
  (SELECT jsonb_build_object('total',COUNT(*),'answered',COUNT(*) FILTER(WHERE i.state='answered'))
    FROM response_invitations i WHERE i."questionId"=e.id AND i.revision=e.revision HAVING COUNT(*)>0) AS invitations
  FROM feed_entries e LEFT JOIN recommended_memberships mm ON mm."memberId"=e.id LEFT JOIN users u ON u.id=e."authorId"`;
function entries(rows: Array<Record<string, any>>): Entry[] {
  return rows.map(row => ({ ...row, author: { id: row.authorId, username: row.username } } as Entry));
}
async function loadEntries(store: Store, ids: string[]) {
  return ids.length ? entries(await store.db.prepare(`${select} WHERE e.id=ANY($1::text[])`).all(ids)) : [];
}
function preview(entry: Entry): FeedPreview {
  return { id: entry.id, revision: entry.revision, excerpt: entry.excerpt, kind: entry.kind, author: entry.author,
    ...(entry.invitations && { invitations: entry.invitations }),
    createdAt: entry.createdAt, updatedAt: entry.updatedAt, hasCorrections: entry.hasCorrections };
}
async function signals(store: Store, userId: string | undefined, rows: Entry[], edges: string[] = [], purpose: 'feed' | 'preview' | 'direct' = 'feed'): Promise<Signals> {
  const ancestors = await recommendedAncestors(store, rows.map(row => row.id));
  const ids = [...new Set([...rows.flatMap(row => [row.id, row.groupId, ...ancestors.get(row.id) ?? []]), ...edges])];
  const result: Signals = { followed: new Map(), related: new Set(), hidden: new Set(), reduced: new Set(), read: new Set(), ancestors };
  if (!ids.length) return result;
  for (const id of await retiredOrganizationIds(store)) result.hidden.add(id);
  if (!userId) return result;
  const marks = await store.db.prepare(`SELECT "targetId",family,action FROM personal_marks
    WHERE "authorId"=$1 AND "targetId"=ANY($2::text[]) AND family IN ('follow','block','read','archive')`).all(userId, ids);
  for (const mark of marks) {
    if (mark.action === 'block' || mark.action === 'archive') result.hidden.add(String(mark.targetId));
    if (mark.action === 'read') result.read.add(String(mark.targetId));
  }
  const following = new Map(marks.filter(mark => mark.family === 'follow').map(mark => [String(mark.targetId), mark.action === 'follow']));
  for (const row of rows) {
    // The nearest explicit decision wins, so unfollowing a child excludes that subtree.
    const decision = [row.id, ...ancestors.get(row.id) ?? [], row.groupId].find(id => following.has(id));
    if (decision && following.get(decision)) result.followed.set(row.id, decision === row.id ? 'direct' : 'inherited');
  }
  // "减少此讨论" affects discovery, not an explicit visit to the original.
  // Blocking, review decisions and all access checks still apply.
  const hidden = await store.db.prepare('SELECT "messageId" FROM feed_hidden WHERE "userId"=$1 AND "messageId"=ANY($2::text[])').all(userId, ids);
  for (const row of hidden) {
    result.reduced.add(String(row.messageId));
    if (purpose !== 'direct') result.hidden.add(String(row.messageId));
  }
  if ((await store.rules()).moderation?.enabled) {
    const rejected = await store.db.prepare(`SELECT target.id FROM unnest($2::text[]) AS target(id)
      JOIN LATERAL (SELECT id,round FROM moderation_cases WHERE "messageId"=target.id ORDER BY revision DESC LIMIT 1) c ON TRUE
      JOIN LATERAL (SELECT verdict FROM moderation_votes WHERE "caseId"=c.id AND round=c.round AND "userId"=$1 ORDER BY position DESC LIMIT 1) v ON TRUE
      WHERE v.verdict='reject'`).all<{ id: string }>(userId, ids);
    for (const row of rejected) result.hidden.add(row.id);
  }
  if (purpose !== 'feed') return result;
  const reading = await store.db.prepare(`SELECT "messageId",body FROM reading_marks
    WHERE "userId"=$1 AND "messageId"=ANY($2::text[]) AND scope='message'`).all(userId, ids);
  const byId = new Map(rows.map(row => [row.id, row]));
  for (const row of reading) {
    result.read.delete(String(row.messageId));
    if (row.body.state !== 'UNREAD' && row.body.version?.revision === byId.get(String(row.messageId))?.revision) result.read.add(String(row.messageId));
  }
  const related = await store.db.prepare(`SELECT "sourceId","targetId",body->>'navigationId' AS navigation FROM (
    SELECT "sourceId","targetId",body FROM notifications WHERE "userId"=$1 AND "deletedAt" IS NULL ORDER BY id DESC LIMIT 120
  ) recent`).all(userId);
  for (const row of related) for (const id of [row.sourceId, row.targetId, row.navigation]) if (typeof id === 'string') result.related.add(id);
  for (const row of rows) if (row.authorId === userId) result.related.add(row.id);
  return result;
}
const follows = (row: Entry, state: Signals) => state.followed.has(row.id);
const relevant = (row: Entry, state: Signals) => state.related.has(row.id) || state.related.has(row.groupId);
const excluded = (row: Entry, state: Signals) => [row.id, row.groupId, ...state.ancestors.get(row.id) ?? []].some(id => state.hidden.has(id));
// Authors can inspect restricted content in the workbench. The public texts on
// the writer's tab must also pass anonymous access, including their dependencies.
const publicRestrictions = (store: Store, ids: string[]) =>
  withModerationViewer(undefined, () => inaccessibleMessages(store, ids));

/** Recheck all edges and their endpoints before attaching a preview to another card. */
export async function visiblePreviews(store: Store, userId: string | undefined, ids: string[], edges: string[] = [],
  purpose: 'preview' | 'direct' | 'published' = 'preview') {
  const rows = await loadEntries(store, [...new Set(ids)]);
  const state = await signals(store, userId, rows, edges, purpose === 'published' ? 'preview' : purpose);
  const all = [...new Set([...ids, ...edges])];
  const blocked = await (purpose === 'published' ? publicRestrictions(store, all) : inaccessibleMessages(store, all, userId));
  for (const id of state.hidden) blocked.add(id);
  const previews = new Map(rows.filter(row => !blocked.has(row.id) && !excluded(row, state)).map(row => [row.id, preview(row)]));
  return { previews, blocked, hidden: state.hidden, followed: state.followed, reduced: state.reduced };
}
const reasons = (row: Entry, state: Signals) =>
  [follows(row, state) ? '你关注的消息或分类' : relevant(row, state) ? '与你的参与有关' : '近期讨论，发现新的内容'];

/** Only visible replies may affect a followed subject's rank. For a writer's
 * own posts show responses from other people without changing post order. */
export async function recentActivity(store: Store, userId: string | undefined, ids: string[], mine = false) {
  const result = new Map<string, { sequence: number; updates: FeedItem['updates'] }>();
  if (!ids.length) return result;
  // Exclude the writer’s own follow-ups before the per-topic limit, so a
  // series of notes cannot displace all of the replies they received.
  const rows = await store.db.prepare(`SELECT * FROM (
    SELECT *, row_number() OVER (PARTITION BY target ORDER BY sequence DESC,id DESC) AS position
    FROM (${edgeSql('target', { otherAuthorsOnly: mine })}) edges
  ) ranked WHERE position<=6 ORDER BY sequence DESC,id DESC`).all<Edge>(ids);
  if (!rows.length) return result;
  const { previews, blocked } = await visiblePreviews(store, userId, rows.map(row => row.source), rows.map(row => row.id),
    mine ? 'published' : 'preview');
  for (const row of rows) {
    const source = previews.get(row.source);
    if (!source || blocked.has(row.id)) continue;
    const entry = result.get(row.target) ?? { sequence: row.sequence, updates: [] };
    if (entry.updates.length >= 2 || entry.updates.some(update => update.id === source.id)) continue;
    entry.updates.push({ ...source, relation: row.relation });
    result.set(row.target, entry);
  }
  return result;
}

/** Every content message competes independently, regardless of classification depth. */
async function createSession(store: Store, userId: string, mode: FeedMode, retained: string[] = []) {
  const recent = mode === 'following' ? [] : entries(await store.db.prepare(`${select} ORDER BY e.sequence DESC,e.id DESC LIMIT $1`).all(CANDIDATES));
  // An explicit follow must not be displaced by newer descendants of a
  // large category before it even reaches the following tab's candidate pool.
  const followed = await store.db.prepare(`WITH RECURSIVE watched AS (
    SELECT "targetId",sequence FROM personal_marks WHERE "authorId"=$1 AND family='follow' AND action='follow'
      ORDER BY sequence DESC,"targetId" DESC LIMIT 200
  ), tree(id) AS (
    SELECT "targetId" FROM watched
    UNION SELECT mm."memberId" FROM tree t JOIN recommended_memberships mm ON mm."parentId"=t.id
      WHERE NOT EXISTS(SELECT 1 FROM personal_marks p WHERE p."authorId"=$1 AND p.family='follow' AND p.action='unfollow' AND p."targetId"=mm."memberId")
  ), ids AS (
    SELECT e.id FROM tree t JOIN feed_entries e ON e.id=t.id
    UNION SELECT e.id FROM tree t JOIN feed_entries e ON e."contextId"=t.id
  ) SELECT e.id,w.sequence AS "followedAt" FROM ids JOIN feed_entries e ON e.id=ids.id
    LEFT JOIN watched w ON w."targetId"=e.id
    ORDER BY CASE WHEN $2 THEN w.sequence END DESC NULLS LAST,e.sequence DESC,e.id DESC LIMIT 120`)
    .all<{ id: string; followedAt: number | null }>(userId, mode === 'following');
  const relevantIds = mode === 'following' ? [] : await store.db.prepare(`WITH recent AS (
    SELECT "sourceId","targetId",body->>'navigationId' AS navigation FROM notifications
    WHERE "userId"=$1 AND "deletedAt" IS NULL ORDER BY id DESC LIMIT 80
  ) SELECT DISTINCT e.id FROM recent n JOIN feed_entries e ON e.id=n."sourceId" OR e.id=n."targetId" OR e.id=n.navigation`).all<{ id: string }>(userId);
  const candidates = [...new Map([...recent, ...await loadEntries(store, [...new Set([...followed, ...relevantIds].map(row => row.id).concat(retained))])].map(row => [row.id, row])).values()]
    .sort((a, b) => b.sequence - a.sequence || b.id.localeCompare(a.id));
  const state = await signals(store, userId, candidates), blocked = await inaccessibleMessages(store, candidates.map(row => row.id), userId);
  const available = new Map(candidates.filter(row => !blocked.has(row.id) && !excluded(row, state)).map(row => [row.id, row]));
  const groups = new Map<string, Group>();
  // Score every row against the same instant so scan time cannot break ties
  // or change a pagination cursor when the same batch is refreshed.
  const rankedAt = Date.now();
  for (const row of candidates) {
    if (!available.has(row.id) || mode === 'following' && !follows(row, state)) continue;
    const age = Math.max(0, (rankedAt - Date.parse(row.updatedAt)) / 86400000);
    const score = (follows(row, state) ? 60 : 0) + (relevant(row, state) ? 30 : 0) + (!state.read.has(row.id) ? 8 : 0) + 14 / (1 + (Number.isFinite(age) ? age : 0));
    groups.set(row.id, { id: row.id, score, sequence: row.sequence, authorId: row.authorId });
  }
  const activity = mode === 'following' ? await recentActivity(store, userId, [...groups.keys()]) : undefined;
  if (activity) {
    const explicit = new Map(followed.map(row => [row.id, row.followedAt]));
    for (const group of groups.values()) {
      group.sequence = Math.max(group.sequence, explicit.get(group.id) ?? 0, activity.get(group.id)?.sequence ?? 0);
    }
  }
  const remaining = [...groups.values()].sort((a, b) => (mode === 'recommended' ? b.score - a.score : 0) || b.sequence - a.sequence || b.id.localeCompare(a.id));
  const ordered: Group[] = [];
  while (remaining.length) {
    // Reserve discovery positions and avoid long runs from one author. This does not change truth or stance.
    const discovery = mode === 'recommended' && ordered.length % 5 === 4 ? remaining.findIndex(group => group.score < 30) : -1;
    const differentAuthor = mode === 'recommended' && ordered.length >= 2 && ordered.at(-1)!.authorId === ordered.at(-2)!.authorId
      ? remaining.findIndex(group => group.authorId !== ordered.at(-1)!.authorId) : -1;
    const index = differentAuthor >= 0 ? differentAuthor : discovery >= 0 ? discovery : 0;
    ordered.push(remaining.splice(index, 1)[0]!);
  }
  return { ids:ordered.map(group=>group.id), available, state, activity };
}

export async function feedPage(store: Store, userId: string, query: Query): Promise<FeedPage> {
  if (query.mode === 'latest') return latestPage(store, userId, query);
  if (query.mode === 'mine') {
    const { rows, nextCursor } = await chronologicalPage(store, userId, query, 'mine');
    const activity = await recentActivity(store, userId, rows.map(row => row.id), true);
    return { mode: 'mine', items: rows.map(row => ({
      ...preview(row), reasons: [], updates: activity.get(row.id)?.updates ?? [],
    })), nextCursor };
  }
  let cache = sessions.get(store);
  if (!cache) sessions.set(store,cache=new FeedSessions());
  const items: FeedItem[] = [];
  if (!query.cursor) {
    // Ranking already loaded and authorized the first window in this same read snapshot.
    const {ids,available,state,activity} = await createSession(store,userId,query.mode,query.retain);
    for (const id of ids.slice(0,query.limit)) {
      const row = available.get(id)!;
      items.push({...preview(row),reasons:reasons(row,state),updates:activity?.get(id)?.updates ?? []});
    }
    const nextCursor = ids.length > items.length ? cache.remember(userId,query.mode,ids)+':'+items.length : null;
    return {mode:query.mode,items,nextCursor};
  }
  const match = /^([A-Za-z0-9_-]{43}):(\d{1,4})$/.exec(query.cursor);
  const ids = match && cache.find(userId,query.mode,match[1]);
  if (!ids) throw new DomainError('这批推荐已更新，请刷新后继续浏览', 409, 'FEED_EXPIRED');
  let offset = Number(match[2]);
  if (offset > ids.length) throw new DomainError('分页游标无效');
  // Every subsequent page rechecks current preferences and readability.
  let scan = Math.max(20,query.limit);
  while (offset < ids.length && items.length < query.limit) {
    // Blocking or hiding a whole branch can leave a long prefix of stale IDs.
    // Authorize them in batches, advancing only as far as the last consumed row.
    const batch = ids.slice(offset, offset + scan).map(id=>id.value);
    scan = Math.min(CANDIDATES,scan*2);
    const rows = await loadEntries(store, batch);
    const state = await signals(store, userId, rows), blocked = await inaccessibleMessages(store, rows.map(row => row.id), userId);
    const available = new Map(rows.filter(row => !blocked.has(row.id) && !excluded(row, state)).map(row => [row.id, row]));
    for (const id of batch) {
      offset++;
      const row = available.get(id);
      if (!row || query.mode === 'following' && !follows(row,state)) continue;
      items.push({ ...preview(row), reasons: reasons(row,state), updates: [] });
      if (items.length===query.limit) break;
    }
  }
  if (query.mode === 'following') {
    const activity = await recentActivity(store, userId, items.map(item => item.id));
    for (const item of items) item.updates = activity.get(item.id)?.updates ?? [];
  }
  return { mode: query.mode, items, nextCursor: offset < ids.length ? match[1]+':'+offset : null };
}

/** Hash only the final, user-visible previews. A client hint never authorizes or ranks a row. */
export function feedResponse(page:FeedPage, query:Query):FeedPage {
  const retain = query.retain ?? [];
  const known = query.versions && query.versions.length === retain.length
    ? new Map(retain.map((id,i)=>[id,query.versions![i]])) : undefined;
  const items = page.items.map(item=>({...item,version:createHash('sha256').update(JSON.stringify(item)).digest('base64url').slice(0,16)}));
  if (!known) return {...page,items};
  const changed=items.filter(item=>known.get(item.id)!==item.version);
  if (!changed.length && items.length===retain.length && items.every((item,i)=>item.id===retain[i]))
    return {...page,items:[],unchanged:true};
  return {...page,items:changed,order:items.map(item=>item.id)};
}

const latestCursor = z.object({ through: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  sequence: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), id: z.string().max(200) }).strict();
type PageQuery = Pick<Query, 'limit' | 'cursor'>;

export async function latestPage(store: Store, userId: string | undefined, query: Query): Promise<FeedPage> {
  const { rows, nextCursor } = await chronologicalPage(store, userId, query, 'latest');
  return { mode: 'latest', items: rows.map(row => ({
    ...preview(row), reasons: ['按发布时间和更新顺序展示'], updates: [],
  })), nextCursor };
}

export async function reducedPage(store: Store, userId: string, query: PageQuery): Promise<ReducedFeedPage> {
  const { rows, nextCursor } = await chronologicalPage(store, userId, query, 'reduced');
  return { items: rows.map(preview), nextCursor };
}

async function chronologicalPage(store: Store, userId: string | undefined, query: PageQuery, source: 'latest' | 'reduced' | 'mine') {
  const mine = source === 'mine', reduced = source === 'reduced';
  if (source !== 'latest' && !userId) throw new DomainError('请先登录', 401);
  // A cursor is a position, never authority to select an author. Scope it to
  // this tab and account even though the index scan uses only the session ID.
  const schema = mine ? latestCursor.extend({ writer: z.literal(userId!) }) : latestCursor;
  let cursor: z.infer<typeof latestCursor>;
  try { cursor = query.cursor ? schema.parse(JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8')))
    : { through: await store.latestSequence(), sequence: Number.MAX_SAFE_INTEGER, id: '', ...(mine && { writer: userId }) }; }
  catch { throw new DomainError('分页游标无效'); }
  const items: Entry[] = [];
  let more = false;
  const scope = reduced ? 'JOIN feed_hidden h ON h."messageId"=e.id AND h."userId"=$4' : '';
  const author = mine ? `AND e."authorId"=$4 AND e.kind='讨论'` : '';
  // Bounded scans also cope with batches of rejected, blocked or hidden content.
  for (let scan = 0; scan < 5 && items.length < query.limit; scan++) {
    const rows = entries(await store.db.prepare(`${select} ${scope} WHERE e.sequence<=$1 AND (e.sequence,e.id)<($2,$3) ${author}
      ORDER BY e.sequence DESC,e.id DESC LIMIT 80`).all(cursor.through, cursor.sequence, cursor.id, ...(source === 'latest' ? [] : [userId])));
    const state = await signals(store, userId, rows, [], reduced ? 'direct' : 'preview');
    const ids = rows.map(row => row.id);
    const blocked = await (mine ? publicRestrictions(store, ids) : inaccessibleMessages(store, ids, userId));
    more = rows.length === 80;
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index]!; cursor = { ...cursor, sequence: row.sequence, id: row.id };
      if (!blocked.has(row.id) && !excluded(row, state)) items.push(row);
      if (items.length === query.limit) { more ||= index < rows.length - 1; break; }
    }
    if (!more) break;
  }
  return { rows: items, nextCursor: more ? Buffer.from(JSON.stringify(cursor)).toString('base64url') : null };
}

export async function hideFeedMessage(store: Store, userId: string, messageId: string, hidden: boolean) {
  if (hidden) {
    if (!(await store.db.prepare('SELECT 1 FROM feed_entries WHERE id=$1').get(messageId))) throw new DomainError('消息不存在', 404);
    await store.db.prepare('INSERT INTO feed_hidden("userId","messageId") VALUES($1,$2) ON CONFLICT DO NOTHING').run(userId, messageId);
  } else await store.db.prepare('DELETE FROM feed_hidden WHERE "userId"=$1 AND "messageId"=$2').run(userId, messageId);
}
