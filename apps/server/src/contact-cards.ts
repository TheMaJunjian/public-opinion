import { defaultContactPolicy, type ContactCard, type ContactPage, type ContactPolicy, type ContactSection } from '@gonglun/core';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { DomainError, type Store } from './db.js';
import { scanVisiblePage, type PagePosition } from './page-continuation.js';
import { recentActivity, visiblePreviews } from './feed.js';
import { parentsFor } from './discussion-reader.js';
import { contactPolicy } from './invitation-model.js';

const cards = `SELECT u.id,u.name AS username,COALESCE(p.policy,$2::jsonb) AS policy,
  EXISTS (SELECT 1 FROM contact_blocks b WHERE b."userId"=$1 AND b."blockedId"=u.id) AS blocked
  FROM users u LEFT JOIN contact_policies p ON p."userId"=u.id
  WHERE u.id<>'system' AND NOT EXISTS(SELECT 1 FROM disabled_accounts d WHERE d."userId"=u.id)`;

export async function findContacts(store: Store, viewer: string, q: string) {
  return store.db.prepare(`${cards} AND u.id<>$1 AND (strpos(lower(u.name),lower($3))>0 OR u.id=$3)
    ORDER BY (u.id=$3 OR lower(u.name)=lower($3)) DESC,lower(u.name),u.id LIMIT 20`)
    .all<ContactCard>(viewer, defaultContactPolicy, q);
}

export async function contactCard(store: Store, viewer: string | undefined, id: string) {
  const person = await store.db.prepare(cards + ' AND u.id=$3').get<ContactCard>(viewer ?? null, defaultContactPolicy, id);
  if (!person) throw new DomainError('找不到这位与会者', 404);
  return person;
}

// Older clients used a numeric boundary. New pages keep both ordering keys
// private, including when the last scanned item is no longer publicly visible.
export const contactCursor = z.union([
  z.string().regex(/^[1-9]\d{0,15}$/).transform(Number).pipe(z.number().int().positive().max(Number.MAX_SAFE_INTEGER)),
  z.string().min(38).max(1200).regex(/^[A-Za-z0-9_-]+$/),
]).optional();
type ContactCursor = z.infer<typeof contactCursor>;

export function scanContactPage<T>(
  { viewer, id, section, cursor }: { viewer?: string; id: string; section: ContactSection | 'publications'; cursor?: ContactCursor },
  load: Parameters<typeof scanVisiblePage<T>>[2]) {
  return scanVisiblePage<T>(['contact', viewer, id, section], cursor, load);
}

export async function contactPage(store: Store, viewer: string | undefined, id: string, cursor?: ContactCursor): Promise<ContactPage> {
  const person = await contactCard(store, viewer, id);
  const scope = { viewer, id, section: 'publications' as const, cursor };
  const { items, nextCursor } = await scanContactPage<ContactPage['messages'][number]>(scope, async (before, limit) => {
    const entries = await store.db.prepare(`SELECT id,sequence FROM feed_entries WHERE "authorId"=$1
      AND (sequence,id)<($2,$3) ORDER BY sequence DESC,id DESC LIMIT $4`).all<PagePosition>(id, before.sequence, before.id, limit);
    const { previews } = await visiblePreviews(store, viewer, entries.map(e => e.id), [], 'published');
    return entries.map(entry => ({ ...entry, item: previews.get(entry.id) }));
  });
  const ids = items.map(item => item.id);
  const { parents } = await parentsFor(store, viewer, ids, true);
  const recent = await recentActivity(store, viewer, ids, true);
  return { person, nextCursor, messages: items.map(item => ({ ...item,
    inReplyTo: parents.get(item.id), updates: recent.get(item.id)?.updates })) };
}

export async function changeContactPolicy(store: Store, userId: string, input: ContactPolicy) {
  const current = await contactPolicy(store, userId);
  const updated = { ...input, version: input.version + 1 };
  if (isDeepStrictEqual(updated, current)) return current;
  if (current.version !== input.version) throw new DomainError('联系设置已变化，请刷新后重新确认', 409);
  await store.db.prepare(`INSERT INTO contact_policies VALUES($1,$2)
    ON CONFLICT("userId") DO UPDATE SET policy=excluded.policy`).run(userId, updated);
  return updated;
}
export async function changeBlock(store: Store, viewer: string, target: string, blocked: boolean) {
  if (viewer === target || target === 'system') throw new DomainError('请选择其他与会者');
  await store.user(target);
  if (blocked) await store.db.prepare('INSERT INTO contact_blocks VALUES($1,$2) ON CONFLICT DO NOTHING').run(viewer, target);
  else await store.db.prepare('DELETE FROM contact_blocks WHERE "userId"=$1 AND "blockedId"=$2').run(viewer, target);
  return { blocked };
}
