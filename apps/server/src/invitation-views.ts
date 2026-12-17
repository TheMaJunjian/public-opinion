import {
  invitationTask, textOf, type InvitationTasksPage, type InvitationPage, type InvitationEvent, type InvitationMessage, type InvitationView,
  type InvitationVote, type Participant, type Message, type DiscussionTerms,
} from '@gonglun/core';
import { z } from 'zod';
import { dataOf } from './economy.js';
import { rewardPage, rewardView, type ItemTallies } from './invitation-reward-views.js';
import { now, DomainError, type Store } from './db.js';
import { scanVisiblePage } from './page-continuation.js';
import { visiblePreviews } from './feed.js';
import { inaccessibleReferences } from './moderation-visibility.js';
import { boundedExcerpt } from './excerpt.js';
import { eventItemNumbers, invitationItems } from './invitation-items.js';
import { invitationById, invitationPassage, mayReview, reviewTallies, rewardKey, type Address, type InvitationRecord } from './invitation-model.js';

const identifier = z.string().min(1).max(100);
export const pageCursor = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER).default(Number.MAX_SAFE_INTEGER);
export const invitationQuery = z.object({
  box: z.enum(['received', 'sent', 'promised', 'supported', 'disputes', 'question']),
  questionId: identifier.optional(), cursor: pageCursor,
  limit: z.coerce.number().int().min(1).max(30).default(12),
}).strict();

export const invitationTasksQuery = z.object({
  cursor: z.string().min(38).max(1200).regex(/^[A-Za-z0-9_-]+$/).optional(),
}).strict();

async function termsFor(store: Store): Promise<DiscussionTerms> {
  const { version, protocolFee, moderation, settlementDelayMs } = await store.rules();
  return { version, protocolFee, settlementDelayMs, ...(moderation && {
    moderation: { enabled: moderation.enabled, fee: moderation.fee, deposit: moderation.deposit },
  }) };
}

export async function invitationCounts(store: Store, ids: string[], viewer?: string) {
  const { previews } = await visiblePreviews(store, viewer, ids, [], 'direct');
  return Object.fromEntries([...previews].map(([id, item]) => [id, item.invitations ?? { total: 0, answered: 0 }]));
}
const keyOf = (ref: Address) => JSON.stringify([ref.messageId, ref.revision]);
async function publications(store: Store, viewer: string | undefined, addresses: Address[], full: boolean) {
  const refs = new Map(addresses.map(ref => [keyOf(ref), ref]));
  const inputs = [...refs.values()].map(({ messageId: id, revision }) => ({ id, revision }));
  // Check both the selected historical version AND today's visibility. Never
  // substitute an edited question for the one the parties actually addressed.
  const restricted = await inaccessibleReferences(store, inputs, undefined);
  const { previews } = await visiblePreviews(store, viewer, inputs.map(i => i.id), [], 'direct');
  const rows = await store.db.prepare(`SELECT r.body, (m.body::jsonb->>'revision')::integer AS current,
    u.id,u.name AS username FROM jsonb_to_recordset($1::jsonb) i(id text,revision integer)
    JOIN revisions r ON r."messageId"=i.id AND r.revision=i.revision
    JOIN messages m ON m.id=i.id JOIN users u ON u.id=m."authorId"`)
    .all<{body: string; current: number; id: string; username: string}>(JSON.stringify(inputs));
  const data = new Map(rows.map(row => {
    const message = JSON.parse(row.body) as Message;
    return [JSON.stringify([message.id, message.revision]), { message, row }];
  }));
  return (reference: Address): InvitationMessage => {
    const key = keyOf(reference), item = data.get(key);
    if (!item) throw new DomainError('邀请关联的发言版本不存在', 404);
    const { row, message } = item;
    const readable = !restricted.has(key) && previews.has(reference.messageId);
    const passage = readable ? invitationPassage(message, reference) : null;
    const content = passage?.text ?? null;
    return {
      reference: readable ? reference : { messageId: reference.messageId, revision: reference.revision },
      currentRevision: row.current, author: { id: row.id, username: row.username },
      text: content && !full ? boundedExcerpt(content, 210) : content,
      ...(full && passage && passage.start !== (reference.range?.start ?? 0) && { textStart: passage.start }),
    };
  };
}

const eventsPerPage = 24;
async function timeline(store: Store, invitation: InvitationRecord, before: number, showItems: boolean, itemVotes: ItemTallies, excluded?: Set<string>) {
  const select = `SELECT e.id,e.position,e."actorId",COALESCE(u.name,'公论规则') AS username,
    e.action,e."createdAt",e.amount,e.vote,
    CASE WHEN e.action IN ('invite-dispute','invite-review','answer','supplement') OR
      e."perItem" AND e.action IN ('invite-close','invite-confirm','invite-return') THEN m.body END AS body
    FROM invitation_events e JOIN messages m ON e.id=m.id LEFT JOIN users u ON u.id=e."actorId"
    WHERE e."invitationId"=$1`;
  type Entry = { id: string; position: number; actorId: string; username: string; action: InvitationEvent['action'];
    createdAt: string; amount: number | null; vote: InvitationVote | null; body: string | null };
  const rows = await store.db.prepare(select + ' AND e.position<$2 ORDER BY e.position DESC LIMIT $3')
    .all<Entry>(invitation.id, before, eventsPerPage + 1);
  const page = rows.slice(0, eventsPerPage).reverse();
  // A long run of supporters or votes must not push the actual objection off
  // the decision screen. Keep the current case separate from event pagination.
  const dispute = invitation.reviewStartsAt && (page.find(r => r.action === 'invite-dispute') ??
    await store.db.prepare(select + " AND e.action='invite-dispute'").get<Entry>(invitation.id));
  const objections = invitation.rewardCount ? await store.db.prepare(select + " AND e.action='invite-dispute'")
    .all<Entry>(invitation.id) : [];
  const refs = [...page, ...objections, ...(dispute ? [dispute] : [])].filter(r => r.body).map(r => ({ id: r.id, revision: 1 }));
  const restricted = await inaccessibleReferences(store, refs, undefined);
  const event = (row: Entry): InvitationEvent => {
    const message = row.body && !restricted.has(JSON.stringify([row.id, 1])) ? JSON.parse(row.body) as Message : undefined;
    const itemNumbers = showItems && message ? eventItemNumbers(message) : undefined;
    const excludedItems = row.vote && invitation.rewardCount && itemNumbers
      ? itemNumbers.filter(n => itemVotes.get(rewardKey(invitation.id, n))?.excluded.has(row.id)) : undefined;
    // A redacted multi-question vote does not have a single reliable count.
    // The item view can still tell the voter whether their own opinion counted.
    const counted = invitation.rewardCount ? (excludedItems ? excludedItems.length < itemNumbers!.length : undefined)
      : !excluded?.has(row.id);
    const outcome = row.action === 'invite-close' && message ? dataOf(message).outcome as InvitationEvent['outcome'] : undefined;
    return {
      id: row.id, actor: { id: row.actorId, username: row.username }, action: row.action, createdAt: row.createdAt,
      ...(row.amount !== null && { amount: row.amount }), ...(row.vote && { vote: row.vote, counted }),
      ...(outcome && { outcome }), ...(excludedItems?.length && { excludedItems }),
      ...(itemNumbers && { itemNumbers }),
      ...((row.action === 'invite-dispute' || row.action === 'invite-review') && { reason: message ? textOf(message) : null }),
    };
  };
  return { objections: new Map(objections.map(entry => [entry.id, event(entry)])),
    events: page.map(event), ...(dispute && { objection: event(dispute) }),
    ...(rows.length > eventsPerPage && { eventCursor: page[0]!.position }) };
}

export async function invitationViews(store: Store, rows: InvitationRecord[], viewer?: string, before?: number,
  provided?: Awaited<ReturnType<typeof rewardPage>>): Promise<InvitationView[]> {
  const full = before !== undefined;
  if (!rows.length) return [];
  const ids = rows.map(r => r.id);
  const users = await store.db.prepare('SELECT id,name AS username FROM users WHERE id=ANY($1::text[])')
    .all<Participant>(rows.flatMap(row => [row.inviteeId, row.inviterId]));
  const people = new Map(users.map(user => [user.id, user]));
  const support = await store.db.prepare(`SELECT "invitationId",COUNT(*) - 1 AS supporters,
    MAX(amount) FILTER(WHERE "userId"=$2) AS mine, BOOL_OR(confirmed) FILTER(WHERE "userId"=$2) AS confirmed
    FROM invitation_contributions WHERE "invitationId"=ANY($1::text[]) GROUP BY "invitationId"`)
    .all<{ invitationId: string; supporters: number; mine: number | null; confirmed: boolean | null }>(ids, viewer ?? null);
  const votes = await reviewTallies(store, rows.filter(r => r.reviewStartsAt).map(r => r.id), viewer);
  const rewards = provided ?? await rewardPage(store, rows, viewer);
  const itemVotes = await reviewTallies(store, [...rewards.byId.keys()], viewer, true);
  const publication = await publications(store, viewer,
    [...rows.flatMap(row => [row.target, row.answer, row.supplement].filter((ref): ref is Address => !!ref)),
      ...rewards.addresses], full);
  const byInvitation = await invitationItems(store, ids);
  const views: InvitationView[] = [];
  for (const row of rows) {
    const backers = support.find(item => item.invitationId === row.id)!;
    const reviews = votes.get(row.id);
    const question = publication(row.target), answer = row.answer ? publication(row.answer) : undefined;
    const supplement = row.supplement ? publication(row.supplement) : undefined;
    // A hidden passage can't be treated as evidence that an item went unanswered.
    const details = rewards.byId.get(row.id);
    const split = details && await rewardView(store, row, details, viewer, publication, itemVotes, full);
    const items = question.text && (split || (!answer || answer.text) && (!supplement || supplement.text))
      ? byInvitation.get(row.id) : undefined;
    const { objections, ...history } = full
      ? await timeline(store, row, before, !!items, itemVotes, reviews?.excluded) : { objections: undefined };
    if (split && details) for (const item of split.rewards) {
      const objection = details[item.number - 1]!.objectionId;
      if (objection && objections) item.objection = objections.get(objection);
      if (items && item.unavailable) {
        const original = items[item.number - 1]!;
        items[item.number - 1] = { number: original.number, question: original.question };
      }
    }
    views.push({
      ...split, ...history,
      ...(items && !split?.rewards.some(r => r.unavailable) && {
        itemProgress: { total: items.length, matched: items.filter(i => i.answer || i.supplement).length },
      }),
      ...(full && items && { items }),
      id: row.id, inviter: people.get(row.inviterId)!, invitee: people.get(row.inviteeId)!,
      question, answer, supplement, policy: row.policy, requirement: row.requirement,
      state: row.state, settlement: row.settlement, outcome: row.outcome ?? undefined,
      createdAt: row.createdAt, dueAt: row.dueAt, reviewStartsAt: row.reviewStartsAt ?? undefined,
      amount: row.amount, supporters: backers.supporters,
      myContribution: backers.mine ?? undefined, confirmed: split ? undefined : backers.confirmed ?? undefined,
      canReview: split ? split.rewards.some(r => r.canReview) :
        !!(full && viewer && question.text && answer?.text && (!supplement || supplement.text)) &&
          await mayReview(store, row, viewer!, now()),
      myVote: reviews?.mine ?? undefined, votes: { pay: reviews?.pay ?? 0, refund: reviews?.refund ?? 0 },
    });
  }
  return views;
}

/** Use the public projection even for an author who can inspect restricted material. */
export async function publishedInvitations(store: Store, viewer: string | undefined, rows: InvitationRecord[], directQuestion?: string) {
  if (!rows.length) return [];
  // An explicit visit still shows a question reduced in discovery. Only the
  // caller that just checked its public edition may supply this exception.
  const rewards = await rewardPage(store, rows, viewer);
  const sources = (row: InvitationRecord) => [
    ...(row.questionId === directQuestion ? [] : [row.questionId]),
    ...[row.answer, row.supplement, ...(rewards.byId.get(row.id) ?? []).flatMap(r => [r.answer, r.supplement])]
      .flatMap(ref => ref ? [ref.messageId] : []),
  ];
  const { previews, blocked } = await visiblePreviews(store, viewer, [...new Set(rows.flatMap(sources))],
    rows.map(r => r.id), 'published');
  const visible = rows.filter(r => !blocked.has(r.id) && sources(r).every(id => previews.has(id)));
  const items = new Map((await invitationViews(store, visible, viewer, undefined, rewards)).map(row => [row.id, row]));
  return rows.map(row => {
    const view = items.get(row.id);
    return { sequence: row.position, id: row.id, item: view?.question.text && (!view.answer || view.answer.text) &&
      (!view.supplement || view.supplement.text) && !view.rewards?.some(r => r.unavailable) ? view : undefined };
  });
}

/** This account's deadlines survive notification deletion and muting. The
 * cursor stores the deadline, not a lookup into a row which may already close. */
export async function invitationTasks(store: Store, viewer: string, cursor?: string): Promise<InvitationTasksPage> {
  const at = now();
  return scanVisiblePage<InvitationView>(['invitation-tasks', viewer], cursor, async (before, limit) => {
    const from = before.sequence === Number.MAX_SAFE_INTEGER ? at : new Date(before.sequence).toISOString();
    const rows = await store.db.prepare(`WITH decisions AS (
        SELECT id, CASE WHEN state IN ('open','promised') THEN "dueAt"
          WHEN settlement='disputed' AND supplement IS NULL THEN "reviewStartsAt" END AS deadline
        FROM response_invitations WHERE "inviteeId"=$1 AND "dueAt">$2
        UNION ALL
        SELECT i.id,i."dueAt" FROM invitation_contributions c JOIN response_invitations i ON i.id=c."invitationId"
        WHERE c."userId"=$1 AND c.amount>0 AND NOT c.confirmed AND i."rewardCount" IS NULL
          AND i.settlement='pending' AND i."dueAt">$2
        UNION ALL
        SELECT r."invitationId",r."dueAt" FROM invitation_reward_shares s
          JOIN invitation_reward_items r USING ("invitationId",number)
          WHERE s."userId"=$1 AND NOT s.confirmed AND r.settlement='pending'
        UNION ALL
        SELECT i.id,CASE WHEN r.settlement='locked' THEN r."dueAt"
          WHEN r.settlement='disputed' AND r.supplement IS NULL THEN r."reviewStartsAt" END
          FROM response_invitations i JOIN invitation_reward_items r ON r."invitationId"=i.id
          WHERE i."inviteeId"=$1 AND i.state='answered' AND r."dueAt">$2
      ), upcoming AS (
        SELECT id,min(deadline) AS deadline FROM decisions WHERE deadline>$2 GROUP BY id
      )
      SELECT i.*,d.deadline FROM upcoming d JOIN response_invitations i ON i.id=d.id
      WHERE (d.deadline,d.id)>($3,$4)
      ORDER BY d.deadline,d.id LIMIT $5`)
      .all<InvitationRecord & { deadline: string }>(viewer, at, from, before.id, limit);
    const views = await invitationViews(store, rows, viewer);
    return rows.map(({ id, deadline }, index) => {
      const view = views[index]!;
      return { sequence: Date.parse(deadline), id, item: invitationTask(view, viewer, Date.parse(at)) ? view : undefined };
    });
  });
}

export async function invitationDetail(store: Store, id: string, viewer?: string, before = Number.MAX_SAFE_INTEGER): Promise<InvitationPage> {
  return { invitations: await invitationViews(store, [await invitationById(store, id)], viewer, before), terms: await termsFor(store) };
}
export async function invitationPage(store: Store, query: z.infer<typeof invitationQuery>, viewer?: string): Promise<InvitationPage> {
  const { box, cursor, limit, questionId } = query;
  if (box === 'question' && !questionId) throw new DomainError('请选择问题');
  if (!viewer && box !== 'question' && box !== 'disputes') throw new DomainError('请先登录', 401);
  const filter = {
    received: `i."inviteeId"=$1 AND i.state NOT IN ('funding','unfunded')`,
    sent: 'i."inviterId"=$1',
    promised: `i."inviteeId"=$1 AND i.state='promised'`,
    supported: `i."inviterId"<>$1 AND EXISTS(SELECT 1 FROM invitation_contributions c WHERE c."userId"=$1 AND c."invitationId"=i.id)`,
    disputes: `i.settlement='disputed'`,
    question: 'i."questionId"=$1',
  }[box];
  const rows = await store.db.prepare(`SELECT i.* FROM response_invitations i WHERE ${filter}
    AND i.position<$2 AND $1::text IS NOT NULL ORDER BY i.position DESC LIMIT $3`)
    .all<InvitationRecord>(box === 'question' ? questionId : viewer ?? '', cursor, limit + 1);
  const selected = rows.slice(0, limit);
  return { invitations: await invitationViews(store, selected, viewer), terms: await termsFor(store),
    ...(rows.length > limit && { nextCursor: selected.at(-1)!.position }) };
}
