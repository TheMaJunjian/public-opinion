import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { discussionParts, type DiscussionMatch, type DiscussionSearchHit, type DiscussionSearchPage, type Message } from '@gonglun/core';
import { z } from 'zod';
import { DomainError, type Store } from './db.js';
import { parentsFor } from './discussion-reader.js';
import { boundedExcerpt } from './excerpt.js';
import { visiblePreviews } from './feed.js';
import { FEED_EXCERPT_LIMIT, feedContent } from './feed-index.js';

export const discussionSearchQuery = z.object({
  query: z.string().trim().min(1).max(80).refine(value => !value.includes('\0')),
  field: z.enum(['text', 'author']).default('text'),
  limit: z.number().int().min(1).max(30).default(20),
  cursor: z.string().min(1).max(1200).optional(),
  retain: z.array(z.string().min(1).max(200).refine(id => !id.includes('\0'))).min(1).max(30).optional(),
}).strict().refine(input => !input.retain || !input.cursor);
type Query = z.infer<typeof discussionSearchQuery>;
type Position = { sequence: number; id: string };
type Candidate = Position & { sample: string };
const WINDOW = 1000, LONG_POSTS = 60, BATCH = 30;

// A window may end on an inaccessible message. Keep its ID and even the
// position opaque. Like a recommendation session, a restart expires the cursor.
const key = randomBytes(32);
function continuation(viewer: string | undefined, { field, query, cursor }: Query) {
  const context = Buffer.from(JSON.stringify([viewer, field, query]));
  let position: Position = { sequence: Number.MAX_SAFE_INTEGER, id: '' };
  if (cursor) {
    try {
      const data = Buffer.from(cursor, 'base64url');
      const reader = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
      reader.setAAD(context);
      reader.setAuthTag(data.subarray(12, 28));
      position = JSON.parse(Buffer.concat([reader.update(data.subarray(28)), reader.final()]).toString('utf8'));
    } catch { throw new DomainError('这次搜索已失效，请重新搜索', 409); }
  }
  return {
    position,
    after({ sequence, id }: Position) {
      const iv = randomBytes(12), writer = createCipheriv('aes-256-gcm', key, iv);
      writer.setAAD(context);
      const data = writer.update(JSON.stringify({ sequence, id }));
      const tail = writer.final();
      return Buffer.concat([iv, writer.getAuthTag(), data, tail]).toString('base64url');
    },
  };
}

function matchIn(pattern: RegExp, field: DiscussionMatch['field'], value?: string): DiscussionSearchHit['match'] | undefined {
  if (!value) return;
  const hit = pattern.exec(value);
  if (!hit) return;
  const start = hit.index, end = start + hit[0].length;
  const short = (text: string) => text.replace(/\s+/g, ' ');
  const found = { field, start, end, text: short(hit[0]) };
  if (field !== 'body') return { ...found, before: short(value.slice(0, start)), after: short(value.slice(end)) };
  // Prefer the matching sentence over adjacent paragraphs on a small screen.
  const left = Math.max(0, start - 42);
  const prefix = value.slice(left, start).replace(/^[\uDC00-\uDFFF]/, '');
  const suffix = boundedExcerpt(value.slice(end), 50);
  const boundary = /[。！？\n]/u;
  const before = prefix.split(boundary).at(-1)!;
  const stop = suffix.search(boundary);
  return { ...found,
    before: (left && before === prefix ? '…' : '') + short(before.trimStart()),
    after: short(stop < 0 ? suffix : suffix.slice(0, stop + 1)).trimEnd() +
      (stop < 0 && end + suffix.length < value.length ? '…' : '') };
}

async function matches(store: Store, viewer: string | undefined, ids: string[], pattern: RegExp, author: boolean) {
  const { previews } = await visiblePreviews(store, viewer, ids, [], 'published');
  const { parents, suppressed } = await parentsFor(store, viewer, [...previews.keys()], true);
  const allowed = ids.filter(id => previews.has(id) && !suppressed.has(id));
  const bodies = new Map<string, string>();
  if (!author && allowed.length) {
    const rows = await store.db.prepare('SELECT id,body FROM messages WHERE id=ANY($1::text[])')
      .all<{ id: string; body: string }>(allowed);
    for (const row of rows) {
      // Match only what readDiscussion renders. Metadata, hidden parts, links
      // and quoted parent previews must never make a message match.
      const message = feedContent(JSON.parse(row.body) as Message);
      if (message && message.entry.revision === previews.get(row.id)?.revision) bodies.set(row.id, message.content);
    }
  }
  const hits = new Map<string, DiscussionSearchHit>();
  for (const id of allowed) {
    const preview = previews.get(id)!;
    const parts = discussionParts(bodies.get(id) ?? '', preview.kind);
    const match = author ? matchIn(pattern, 'author', preview.author.username)
      : matchIn(pattern, 'title', parts.title) ?? matchIn(pattern, 'body', parts.body);
    if (match) hits.set(id, { ...preview, match, inReplyTo: parents.get(id) });
  }
  return hits;
}

export async function searchDiscussions(store: Store, viewer: string | undefined, input: Query): Promise<DiscussionSearchPage> {
  const author = input.field === 'author';
  // Only whitespace is flexible. Punctuation, SQL wildcards and regexp operators are literal.
  const pattern = new RegExp(input.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'iu');
  if (input.retain) {
    const hits = await matches(store, viewer, [...new Set(input.retain)], pattern, author);
    return { items: [...hits.values()], nextCursor: null };
  }

  const { position, after } = continuation(viewer, input);
  const rows = await store.db.prepare(`SELECT e.id,e.sequence,${author ? "COALESCE(u.name,'与会者')" : 'e.excerpt'} AS sample
    FROM feed_entries e ${author ? 'LEFT JOIN users u ON u.id=e."authorId"' : ''}
    WHERE (e.sequence,e.id)<($1,$2) ORDER BY e.sequence DESC,e.id DESC LIMIT $3`)
    .all<Candidate>(position.sequence, position.id, WINDOW + 1);
  // Bound work independently of how many restricted messages contain the term.
  // The index is sufficient to rule out short posts. A clipped preview may
  // have lost a UTF-16 unit to a surrogate pair, so check those originals too.
  const items: DiscussionSearchHit[] = [];
  let longPosts = 0;
  let batch: Candidate[] = [];
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index]!;
    const clipped = !author && row.sample.length >= FEED_EXCERPT_LIMIT - 1;
    if (clipped) longPosts++;
    if (clipped || pattern.test(row.sample)) batch.push(row);
    const stop = index + 1 === rows.length || index + 1 === WINDOW || longPosts === LONG_POSTS;
    if (batch.length && (stop || batch.length === BATCH)) {
      const hits = await matches(store, viewer, batch.map(entry => entry.id), pattern, author);
      for (const entry of batch) {
        const hit = hits.get(entry.id);
        if (hit) items.push(hit);
        if (items.length === input.limit) return { items, nextCursor: entry === rows.at(-1) ? null : after(entry) };
      }
      batch = [];
    }
    if (stop) return { items, nextCursor: index + 1 < rows.length ? after(row) : null };
  }
  return { items, nextCursor: null };
}
