import {
  contactSections, type ContactActivity, type ContactPosition, type ContactSection, type DiscussionParent,
  type FeedPreview, type InvitationView, type PublicStance,
} from '@gonglun/core';
import { z } from 'zod';
import { contactCard, contactCursor, scanContactPage } from './contact-cards.js';
import { DomainError, type Store } from './db.js';
import { edgeSql, type Edge } from './discussion-links.js';
import { visiblePreviews } from './feed.js';
import type { InvitationRecord } from './invitation-model.js';
import { publishedInvitations } from './invitation-views.js';
import { currentFor, original, publicEvidence, whole } from './public-stances.js';

export const contactActivityQuery = z.object({ section: z.enum(contactSections), cursor: contactCursor }).strict();
type Query = z.infer<typeof contactActivityQuery>;

async function positions(store: Store, viewer: string | undefined, id: string, query: Query): Promise<ContactActivity> {
  const compare = query.section === 'comparison';
  type Row = PublicStance & { targetId: string; sequence: number; myId?: string; mySide?: PublicStance['side']; myDate?: string };
  const page = await scanContactPage<ContactPosition>({ viewer, id, ...query }, async (before, limit) => {
    const rows = await store.db.prepare(`SELECT s."sourceId",s."targetId",s.sequence,s.side,m."createdAt"
      ${compare ? ',v."sourceId" AS "myId",v.side AS "mySide",mine."createdAt" AS "myDate"' : ''}
      FROM display_stances s JOIN feed_entries t ON t.id=s."targetId" AND t.revision=s."targetRevision"
      JOIN messages m ON m.id=s."sourceId"
      JOIN LATERAL (${currentFor('latest', 's."authorId"')}) active ON active."sourceId"=s."sourceId"
      ${compare ? `JOIN LATERAL (${currentFor('other', '$5')}) v ON v."targetKey"=s."targetKey" AND ${original('v')}
        JOIN messages mine ON mine.id=v."sourceId"` : ''}
      WHERE s."authorId"=$1 AND (s.sequence,s."sourceId")<($2,$3) AND ${whole('s')} AND ${original('s')}
      ORDER BY s.sequence DESC,s."sourceId" DESC LIMIT $4`).all<Row>(id, before.sequence, before.id, limit, ...(compare ? [viewer] : []));
    const evidence = rows.flatMap(r => r.myId ? [r.sourceId, r.myId] : [r.sourceId]);
    const { previews, visible } = await publicEvidence(store, viewer, rows.map(r => r.targetId), evidence);
    return rows.map(({ targetId, sequence, sourceId, side, createdAt, myId, mySide, myDate }) => {
      const message = previews.get(targetId);
      const mine = myId && mySide && myDate ? { sourceId: myId, side: mySide, createdAt: myDate } : undefined;
      return { sequence, id: sourceId, item: message && visible(sourceId) && (!compare || mine && visible(mine.sourceId))
        ? { message, person: { sourceId, side, createdAt }, mine } : undefined };
    });
  });
  return { kind: 'positions', ...page };
}

async function dialogue(store: Store, viewer: string, id: string, cursor: Query['cursor']): Promise<ContactActivity> {
  const page = await scanContactPage<{ message: FeedPreview; inReplyTo: DiscussionParent }>(
    { viewer, id, section: 'dialogue', cursor }, async (before, limit) => {
    // Use the same verified links as the reader. A tag, a third-party link
    // between two authors or mere co-presence in a discussion is not a dialogue.
    const candidates = await store.db.prepare(`SELECT m.id,m.sequence FROM messages m
      WHERE m."authorId"=ANY($1::text[]) AND (m.sequence,m.id)<($2,$3) AND EXISTS (
        SELECT 1 FROM refs r JOIN feed_entries t ON t.id=r."targetId"
        WHERE r."sourceId"=m.id AND t."authorId"=ANY($1::text[]) AND t."authorId"<>m."authorId")
      ORDER BY m.sequence DESC,m.id DESC LIMIT $4`).all<{ id: string; sequence: number }>([viewer, id], before.sequence, before.id, limit);
    if (!candidates.length) return [];
    const links = await store.db.prepare(edgeSql('relation', { otherAuthorsOnly: true })).all<Edge>(candidates.map(row => row.id));
    const { previews, blocked } = await visiblePreviews(store, viewer, links.flatMap(r => [r.source, r.target]),
      links.map(r => r.id), 'published');
    const byId = new Map(links.map(row => [row.id, row]));
    return candidates.map(({ id: key, sequence }) => {
      const link = byId.get(key);
      const source = link && previews.get(link.source), target = link && previews.get(link.target);
      if (!link || !source || !target || blocked.has(key) || ![id, viewer].includes(target.author.id)) return { sequence, id: key };
      return { sequence, id: key, item: { message: source, inReplyTo: {
        message: target, relation: link.relation, invitation: link.invitation ?? undefined,
      } } };
    });
  });
  return { kind: 'dialogue', ...page };
}

async function invitations(store: Store, viewer: string | undefined, id: string, query: Query): Promise<ContactActivity> {
  const paired = query.section === 'between' || query.section === 'pending';
  // Only the recipient's own public actions can appear under their responses.
  // An unsolicited invitation says nothing about whether it was seen or accepted.
  const filter = query.section === 'asked' ? 'i."inviterId"=$1' : query.section === 'responses'
    ? `i."inviteeId"=$1 AND i.state IN ('promised','answered','overdue','declined')`
    : `i."inviteeId" IN ($1,$4) AND EXISTS (
      SELECT 1 FROM invitation_contributions c WHERE c."invitationId"=i.id
      AND c."userId"=CASE WHEN i."inviteeId"=$1 THEN $4 ELSE $1 END)
      ${query.section === 'pending' ? 'AND i."dueAt" IS NOT NULL' : ''}`;
  const page = await scanContactPage<InvitationView>({ viewer, id, ...query }, async (before, limit) => {
    const rows = await store.db.prepare(`SELECT i.* FROM response_invitations i WHERE i.position<$2 AND ${filter}
      ORDER BY i.position DESC LIMIT $3`).all<InvitationRecord>(id, before.sequence, limit, ...(paired ? [viewer] : []));
    return publishedInvitations(store, viewer, rows);
  });
  return { kind: 'invitations', ...page };
}

export async function contactActivity(store: Store, viewer: string | undefined, id: string, query: Query) {
  const personal: ContactSection[] = ['dialogue', 'comparison', 'between', 'pending'];
  if (personal.includes(query.section)) {
    if (!viewer) throw new DomainError('请先登录', 401);
    if (viewer === id) throw new DomainError('请选择其他与会者');
  }
  await contactCard(store, viewer, id);
  if (query.section === 'stances' || query.section === 'comparison') return positions(store, viewer, id, query);
  if (query.section === 'dialogue') return dialogue(store, viewer!, id, query.cursor);
  return invitations(store, viewer, id, query);
}
