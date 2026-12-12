import type { MeetingDelta } from './meeting-exchange.js';
import { advanceUsageClock, nextUsageRefresh, usageDay, type UsageClock } from './usage-clock.js';

export const pointsLabel = 'gonglun-points';
export const journalMarker = '<!-- gonglun-usage-journal-v3 -->';
export const pointsMarker = '<!-- gonglun-git-points-v3 -->\n';
export const clockMarker = '<!-- gonglun-usage-clock-v3 -->\n';
export const feePerEntry = 1;
export const historyPageSize = 50;
export const positiveId = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
export const pointUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const pointMember = (association: unknown) => ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(String(association));

export interface GitPointsPolicy { version: 3 | 4; repositoryId: number; journal: number; journalId: number; activatedAt: string; fee: number; service?: import('./git-live.js').GitServiceBinding }
export interface RepositoryClock extends UsageClock { issue: number; comment: number; started: number; through: number }
export interface PointsAccount { available: number; locked: 0; count: number; usage?: RepositoryClock }
export interface PointReceipt {
  id: string; kind: 'usage' | 'publish'; actor: number; user: number; issue: number; comment: number;
  at: string; amount: number; accepted: boolean; balance: number; ruleVersion: 3 | 4; entries?: string[]; reason?: string;
}
export interface PaidBatch { actor: number; comment: number; login: string; delta: MeetingDelta }
export type PointEvidence = { actor: number; issue: number; comment: number; at: number } & (
  { kind: 'beat'; nonce: string; round: number | null } | { kind: 'publish'; login: string; delta: MeetingDelta }
);
export const emptyPointsAccount = (): PointsAccount => ({ available: 0, locked: 0, count: 0 });
export function publicationId(delta: MeetingDelta) {
  const id = delta.entries[0]?.id;
  if (!id?.startsWith('local:') || !pointUuid.test(id.slice(6))) throw new Error('发言请求编号无效。');
  return 'publish-' + id.slice(6);
}

/** Input is the verified GitHub evidence in creation order, with the numeric comment ID breaking ties. */
export class RepositoryPointBook {
  readonly accounts = new Map<number, PointsAccount>();
  readonly histories = new Map<number, PointReceipt[]>();
  readonly receipts = new Map<string, PointReceipt>();
  readonly paid = new Map<number, PaidBatch[]>();
  private readonly entries = new Set<string>();
  private readonly beats = new Set<string>();

  private record(account: PointsAccount, receipt: PointReceipt) {
    account.available = receipt.balance;
    account.count++;
    const rows = this.histories.get(receipt.actor) ?? [];
    rows.push(receipt);
    this.histories.set(receipt.actor, rows);
    this.receipts.set(receipt.actor + '/' + receipt.id, receipt);
  }
  private credit(actor: number, account: PointsAccount, clock: RepositoryClock, comment: number, at: number, reason: string) {
    this.record(account, {id: 'usage-' + comment + '-' + at, kind: 'usage', actor, user: actor, issue: clock.issue, comment,
      at: new Date(at).toISOString(), amount: 1, accepted: true, balance: account.available + 1, ruleVersion: 3, reason});
  }
  private rollover(actor: number, account: PointsAccount, at: number) {
    const clock = account.usage;
    if (!clock || usageDay(at) <= clock.day) return;
    const step = advanceUsageClock(clock, at, 'refresh');
    if (step.award) this.credit(actor, account, clock, clock.comment, nextUsageRefresh(clock.started), '每日刷新等待补发');
    account.usage = {...clock, ...step.clock};
  }
  apply(event: PointEvidence) {
    const {actor, issue, comment, at} = event;
    const account = this.accounts.get(actor) ?? emptyPointsAccount();
    this.accounts.set(actor, account);
    this.rollover(actor, account, at);
    if (event.kind === 'beat') {
      const key = actor + '/' + event.nonce;
      if (this.beats.has(key)) return;
      this.beats.add(key);
      const previous = account.usage;
      const opening = !previous || previous.readyAt === null;
      if (event.round !== (opening ? null : previous.comment)) return;
      const step = advanceUsageClock(previous ?? {day: usageDay(at), earned: 0, readyAt: null}, at, opening ? 'start' : 'tick');
      if (!opening && !step.award) return;
      const clock = {...step.clock, issue, comment, started: opening ? at : previous.started, through: at};
      if (step.award) this.credit(actor, account, clock, comment, at, '使用公论计时贡献');
      account.usage = clock;
      return;
    }
    const id = publicationId(event.delta);
    if (this.receipts.has(actor + '/' + id)) return;
    const entries = event.delta.entries.map(e => e.id);
    const fee = entries.length * feePerEntry;
    const reason = account.available < fee ? '可用贡献点不足' :
      entries.some(entry => this.entries.has(entry)) ? '发言已在其他批次入账' : undefined;
    if (!reason) {
      for (const entry of entries) this.entries.add(entry);
      const batches = this.paid.get(issue) ?? [];
      batches.push({actor, comment, login: event.login, delta: event.delta});
      this.paid.set(issue, batches);
    }
    this.record(account, {id, kind:'publish', actor, user: actor, issue, comment, at: new Date(at).toISOString(),
      amount: -fee, accepted: !reason, balance: reason ? account.available : account.available - fee, ruleVersion: 3, entries, reason});
  }
  refreshDay(serverTime: number) {
    for (const [actor, account] of this.accounts) this.rollover(actor, account, serverTime);
  }
}
