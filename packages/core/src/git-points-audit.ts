import { usageDay } from './usage-clock.js';
import { centralBinding } from './git-live.js';
import type { MeetingDelta } from './meeting-exchange.js';
import { meetingHash, readDeviceBatch, type MeetingScope } from './meeting-integrity.js';
import { clockMarker, feePerEntry, journalMarker, pointsLabel, pointsMarker, pointMember, pointUuid, positiveId,
  RepositoryPointBook, type GitPointsPolicy, type PointEvidence } from './git-points.js';

type Json = Record<string, unknown>;
export type GitEvidenceRequest = (path: string, signal: AbortSignal) => Promise<{data: unknown; response: Response}>;
export interface PointCheckpoint { count: number; digest: string }
type SavedPointProofs = { checkpoint: PointCheckpoint; records: readonly PointEvidence[] };
type ReadPointProofs = (checkpoint: PointCheckpoint, signal: AbortSignal) => Promise<SavedPointProofs | undefined>;
export type RecoveredPointProof = Pick<PointEvidence, 'comment' | 'issue' | 'kind'> & { edited: boolean };
const object = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);
const timestamp = (value: unknown) => typeof value === 'string' ? Date.parse(value) : NaN;
const cleanBody = (value: unknown) => typeof value === 'string' ? value.replace('\r\n','\n') : '';
export const journalBody = (repositoryId: number) => journalMarker + '\n' + JSON.stringify({repositoryId});
function marked(body: string, prefix: string): Json | undefined {
  if (!body.startsWith(prefix)) return;
  try { const value: unknown = JSON.parse(body.slice(prefix.length)); if (object(value)) return value; } catch { /* Ordinary or incomplete comment. */ }
}
function nextPosition(response: Response, seen: Set<string>) {
  const link = /(?:^|,)\s*<([^>]+)>;\s*rel="next"/.exec(response.headers.get('link') ?? '');
  if (!link) return;
  const params = new URL(link[1], 'https://api.github.com').searchParams;
  const position = new URLSearchParams();
  for (const key of ['page', 'after', 'before']) if (params.has(key)) position.set(key, params.get(key)!);
  const next = position.toString();
  if (!next || seen.has(next)) throw new Error('GitHub 返回了重复或缺失的分页位置。');
  seen.add(next);
  return next;
}

/** Inclusion is anchored to the real setup Issue and GitHub's creation time. No repository file sets rates or dates. */
export async function findPointJournal(request: GitEvidenceRequest, repositoryId: number, signal: AbortSignal, pinned?: {journal: number; journalId: number}) {
  function journal(issue: unknown): GitPointsPolicy | undefined {
    if (!object(issue) || 'pull_request' in issue || !positiveId(issue.id) || !positiveId(issue.number) ||
        !object(issue.user) || issue.user.type !== 'Bot' || issue.user.login !== 'github-actions[bot]' ||
        !Number.isFinite(timestamp(issue.created_at))) return;
    const body = cleanBody(issue.body), service = centralBinding(body, repositoryId);
    if (!service && body !== journalBody(repositoryId)) return;
    return {version: service ? 4 : 3, ...(service && {service}), repositoryId, journal: issue.number, journalId: issue.id,
      activatedAt: new Date(timestamp(issue.created_at)).toISOString(), fee: feePerEntry};
  }
  if (pinned) {
    const found = journal((await request('/issues/' + pinned.journal, signal)).data);
    if (found?.journalId !== pinned.journalId || found.journal !== pinned.journal) throw new Error('原计时 Issue 无法核对，仓库贡献点已暂停。');
    return found;
  }
  let position: string | undefined = 'page=1';
  const seen = new Set([position]);
  while (position) {
    const {data, response} = await request('/issues?state=all&labels=' + pointsLabel + '&sort=created&direction=asc&per_page=100&' + position, signal);
    if (!Array.isArray(data)) throw new Error('GitHub 未返回计时 Issue 列表。');
    for (const issue of data) { const found = journal(issue); if (found) return found; }
    position = nextPosition(response, seen);
  }
}

export async function gitDiscussionScope(data: unknown, issue: number): Promise<MeetingScope | undefined> {
  if (!object(data) || data.number !== issue || 'pull_request' in data || !pointMember(data.author_association)) return;
  const room = marked(cleanBody(data.body), '<!-- gonglun-git-discussion-v1 -->\n');
  if (!room || typeof room.meetingId !== 'string' || !pointUuid.test(room.meetingId) || typeof room.title !== 'string' ||
      !room.title.trim() || room.title.length > 200 || !Number.isFinite(timestamp(room.createdAt)) ||
      new Date(timestamp(room.createdAt)).toISOString() !== room.createdAt) return;
  return {meetingId: room.meetingId, baseHash: await meetingHash(JSON.stringify([room.meetingId, []]))};
}
export async function verifiedGitPublication(request: Json, scope: MeetingScope, carrier: string, actor: number) {
  const raw = request.delta;
  if (!object(raw) || !Array.isArray(raw.entries) || !raw.entries.length || !Array.isArray(raw.receipts) ||
      raw.receipts.length !== raw.entries.length || request.fee !== feePerEntry * raw.entries.length) return;
  const checked = await readDeviceBatch(raw, scope, carrier, actor);
  if (checked.entries.some(entry => entry.speakerTitle !== undefined)) return;
  const ids = checked.entries.map(e => e.id);
  if (checked.modified?.length || ids.length !== raw.entries.length || new Set(ids).size !== ids.length ||
      !raw.entries.every((e, i) => object(e) && e.id === ids[i])) return;
  return {...checked, receipts: raw.receipts as MeetingDelta['receipts']};
}

interface Scan {
  full: boolean; pages: number; events: Map<number, PointEvidence | undefined>; rooms: Map<number, MeetingScope | undefined>;
  position: string; seen: Set<string>; since: string; latest: number; serverTime: number;
  editedComments: Map<number, number>;
}
const genesis: PointCheckpoint = {count: 0, digest: '0'.repeat(64)};
const compare = (a: PointEvidence, b: PointEvidence) => a.at - b.at || a.comment - b.comment;
function evidenceKey(e: PointEvidence) {
  // Signed entry IDs bind contents, author and Issue. A later GitHub username change is harmless.
  return [e.at, e.comment, e.actor, e.issue, e.kind, ...(e.kind === 'beat' ? [e.nonce, e.round] : e.delta.entries.map(row => row.id))];
}
function sameEvent(a: PointEvidence, b: PointEvidence) {
  return JSON.stringify(evidenceKey(a)) === JSON.stringify(evidenceKey(b)) &&
    (a.kind !== 'publish' || b.kind === 'publish' && a.login === b.login);
}
export class PointHistoryConflict extends Error {
  constructor(readonly editedComments: number[] = []) { super('GitHub 计时或发言记录与此前核对的历史不一致，无法用原指纹核对账目，仓库贡献点结算已暂停。'); }
}
async function extendCheckpoint(base: PointCheckpoint, events: readonly PointEvidence[], expected: PointCheckpoint | undefined, signal: AbortSignal) {
  let {count, digest} = base;
  if (expected && (expected.count > count + events.length || expected.count === count && expected.digest !== digest)) throw new PointHistoryConflict();
  for (const event of events) {
    signal.throwIfAborted();
    digest = await meetingHash(JSON.stringify([digest, evidenceKey(event)]));
    count++;
    if (expected?.count === count && digest !== expected.digest) throw new PointHistoryConflict();
  }
  return {count, digest};
}

/** The browser and the downloadable archive independently build the same book from the GitHub REST API. */
export class GitPointAudit {
  private readonly issuePrefix: string;
  private events = new Map<number, PointEvidence>();
  private latest: number;
  private scan?: Scan;
  private current?: RepositoryPointBook;
  private ordered: PointEvidence[] = [];
  private recovered = new Map<number, RecoveredPointProof>();
  get verifiedEvidence(): readonly PointEvidence[] { return this.ordered; }
  get recoveredProofs(): ReadonlyMap<number, RecoveredPointProof> { return this.recovered; }
  async verifyPrefix(checkpoint: PointCheckpoint, signal: AbortSignal) {
    await extendCheckpoint(genesis, this.ordered.slice(0, checkpoint.count), checkpoint, signal);
  }
  private refreshedDay = '';
  private lastServerTime = 0;
  fullPages = 0;
  checkpoint?: PointCheckpoint;
  constructor(readonly policy: GitPointsPolicy, private readonly repository: string, private readonly request: GitEvidenceRequest,
    private readonly displayIssue?: number) {
    this.issuePrefix = 'https://api.github.com/repos/' + repository.toLowerCase() + '/issues/';
    this.latest = timestamp(policy.activatedAt);
  }
  hasSeen(comment: number) { return this.events.has(comment); }
  get book() {
    if (!this.current) throw new Error('正在核对 GitHub 计时和发言记录，请稍后重试。');
    return this.current;
  }
  private issueNumber(value: unknown) {
    if (typeof value !== 'string') return;
    const url = value.toLowerCase(), issue = Number(url.slice(this.issuePrefix.length));
    if (positiveId(issue) && url === this.issuePrefix + issue) return issue;
  }
  private async evidence(row: Json, issue: number, scan: Scan, signal: AbortSignal): Promise<PointEvidence | undefined> {
    const {policy} = this;
    const at = timestamp(row.created_at), body = cleanBody(row.body);
    if (!positiveId(row.id) || !positiveId(at) || at !== timestamp(row.updated_at) || at < timestamp(policy.activatedAt) ||
        !object(row.user) || row.user.type !== 'User' || !positiveId(row.user.id) || typeof row.user.login !== 'string' ||
        !row.user.login.trim() || !pointMember(row.author_association)) return;
    const common = {actor: row.user.id, comment: row.id, issue, at};
    if (issue === policy.journal) {
      const beat = marked(body, clockMarker);
      if (beat?.repositoryId === policy.repositoryId && typeof beat.beat === 'string' && pointUuid.test(beat.beat) &&
          (beat.round === null || positiveId(beat.round)) && Object.keys(beat).length === 3)
        return {...common, kind: 'beat', nonce: beat.beat, round: beat.round};
      return;
    }
    const post = marked(body, pointsMarker);
    if (post?.repositoryId !== policy.repositoryId) return;
    if (!scan.rooms.has(issue)) {
      const room = await this.request('/issues/' + issue, signal);
      scan.rooms.set(issue, await gitDiscussionScope(room.data, issue));
    }
    const scope = scan.rooms.get(issue);
    if (!scope) return;
    const delta = await verifiedGitPublication(post, scope, 'https://github.com/' + this.repository.toLowerCase() + '/issues/' + issue, common.actor);
    if (delta) return {...common, kind: 'publish', login: row.user.login, delta};
  }
  private async recover(index: Map<number, PointEvidence>, proof: SavedPointProofs, expected: PointCheckpoint,
    scan: Scan, signal: AbortSignal) {
    const saved = proof.records;
    if (saved.length !== proof.checkpoint.count || saved.length > expected.count ||
        (saved.length === expected.count && proof.checkpoint.digest !== expected.digest)) throw new PointHistoryConflict();
    // The local storage reader sealed the complete receipts, including signatures and GitHub usernames.
    // Independently check that these are exactly the accounting events witnessed before the incident.
    await extendCheckpoint(genesis, saved, proof.checkpoint, signal);
    const recovered = new Map<number, RecoveredPointProof>();
    for (const [i, original] of saved.entries()) {
      signal.throwIfAborted();
      if (i && compare(saved[i - 1], original) >= 0) throw new PointHistoryConflict();
      const live = index.get(original.comment);
      if (live && JSON.stringify(evidenceKey(live)) === JSON.stringify(evidenceKey(original))) continue;
      if (original.kind === 'publish') {
        const { delta } = original;
        const checked = await verifiedGitPublication({ delta, fee: delta.entries.length * feePerEntry }, delta,
          'https://github.com/' + this.repository.toLowerCase() + '/issues/' + original.issue, original.actor);
        if (!checked) throw new PointHistoryConflict();
      }
      index.set(original.comment, original);
      recovered.set(original.comment, { comment: original.comment, issue: original.issue, kind: original.kind,
        edited: !!live || scan.editedComments.get(original.comment) === original.issue });
    }
    return recovered;
  }
  async refresh(signal: AbortSignal, full = false, prior?: PointCheckpoint, readProofs?: ReadPointProofs): Promise<RepositoryPointBook> {
    if (full && this.scan && !this.scan.full) this.scan = undefined;
    if (!this.scan) {
      full ||= !this.current;
      const since = new Date((full ? timestamp(this.policy.activatedAt) : this.latest) - 1000).toISOString();
      this.scan = {full, pages: 0, events: new Map(), rooms: new Map(), editedComments: new Map(),
        position: 'page=1', seen: new Set(['page=1']), since, latest: this.latest, serverTime: Math.max(this.latest, this.lastServerTime)};
    }
    const scan = this.scan;
    while (scan.position) {
      const {response, data} = await this.request('/issues/comments?sort=created&direction=asc&per_page=100&since=' +
        encodeURIComponent(scan.since) + '&' + scan.position, signal);
      if (!Array.isArray(data)) throw new Error('GitHub 未返回完整的仓库评论分页。');
      const page = new Map<number, PointEvidence | undefined>();
      let latest = scan.latest;
      for (const row of data) {
        if (!object(row) || !positiveId(row.id) || !positiveId(timestamp(row.updated_at))) throw new Error('GitHub 评论缺少核对所需的编号或时间。');
        latest = Math.max(latest, timestamp(row.updated_at));
        const issue = this.issueNumber(row.issue_url);
        if (issue && timestamp(row.updated_at) > timestamp(row.created_at)) scan.editedComments.set(row.id, issue);
        const evidence = issue ? await this.evidence(row, issue, scan, signal) : undefined;
        if (evidence || this.events.has(row.id) || scan.events.has(row.id) || page.has(row.id)) page.set(row.id, evidence);
      }
      scan.position = nextPosition(response, scan.seen) ?? '';
      for (const [id, event] of page) scan.events.set(id, event);
      scan.latest = latest;
      scan.serverTime = Math.max(scan.serverTime, Date.parse(response.headers.get('date') ?? '') || 0, latest);
      scan.pages++;
    }
    signal.throwIfAborted();
    const changes = new Map<number, PointEvidence | undefined>();
    let rebuild = scan.full || !this.current;
    const lastEvent = this.ordered.at(-1);
    let recovered = scan.full ? new Map<number, RecoveredPointProof>() : this.recovered;
    for (const [id, event] of scan.events) {
      const old = this.events.get(id);
      const restored = !scan.full && recovered.get(id);
      if (restored) {
        if (!event) {
          if (!restored.edited && scan.editedComments.get(id) === restored.issue) {
            if (recovered === this.recovered) recovered = new Map(recovered);
            recovered.set(id, {...restored, edited: true});
          }
          continue;
        }
        if (old && JSON.stringify(evidenceKey(old)) === JSON.stringify(evidenceKey(event))) {
          if (recovered === this.recovered) recovered = new Map(recovered);
          recovered.delete(id);
        }
      }
      if (!scan.full && old && event && sameEvent(old, event)) continue;
      changes.set(id, event);
      if (old || event && (lastEvent && compare(event, lastEvent) < 0 || usageDay(event.at) < this.refreshedDay)) rebuild = true;
    }
    // The normal incremental read only hashes and applies new records. A rename, deletion or late
    // event needs a complete ordered replay before the previously witnessed prefix can be accepted.
    const index = scan.full ? new Map<number, PointEvidence>() : rebuild ? new Map(this.events) : this.events;
    if (rebuild) {
      for (const [id, event] of changes) { if (event) index.set(id, event); else index.delete(id); }
    }
    let events = rebuild ? Array.from(index.values()) : Array.from(changes.values()).filter((e): e is PointEvidence => !!e);
    events.sort(compare);
    const previous = prior && prior.count >= (this.checkpoint?.count ?? 0) ? prior : this.checkpoint;
    let checkpoint: PointCheckpoint;
    try { checkpoint = await extendCheckpoint(rebuild ? genesis : this.checkpoint!, events, previous, signal); }
    catch (error) {
      if (!(error instanceof PointHistoryConflict)) throw error;
      this.scan = undefined;
      this.current = undefined;
      const editedHere = [...scan.editedComments].filter(([, issue]) => issue === this.displayIssue).map(([id]) => id);
      if (!previous || !readProofs) throw new PointHistoryConflict(editedHere);
      // A partial or incremental read cannot establish what is missing or safely authorize the new tail.
      if (!scan.full) return this.refresh(signal, true, previous, readProofs);
      try {
        const saved = await readProofs(previous, signal);
        if (!saved) throw new PointHistoryConflict();
        recovered = await this.recover(index, saved, previous, scan, signal);
        events = [...index.values()].sort(compare);
        // Keep every live event. A newly inserted event inside the witnessed prefix remains a conflict.
        checkpoint = await extendCheckpoint(genesis, events, previous, signal);
      } catch {
        signal.throwIfAborted();
        throw new PointHistoryConflict(editedHere);
      }
    }
    signal.throwIfAborted();
    const book = rebuild ? new RepositoryPointBook() : this.current!;
    for (const event of events) {
      book.apply(event);
      if (!rebuild) index.set(event.comment, event);
    }
    // Only a GitHub timestamp can close a Beijing day.
    const day = usageDay(scan.serverTime);
    if (rebuild || day !== this.refreshedDay) book.refreshDay(scan.serverTime);
    this.refreshedDay = day;
    this.lastServerTime = scan.serverTime;
    this.current = book;
    this.events = index;
    this.latest = scan.latest;
    if (rebuild) this.ordered = events;
    else for (const event of events) this.ordered.push(event);
    // A stable reference lets readers update already displayed messages only when their source changes.
    if (this.recovered.size !== recovered.size || [...recovered].some(([id, r]) => this.recovered.get(id)?.edited !== r.edited))
      this.recovered = recovered;
    this.checkpoint = checkpoint;
    if (scan.full) this.fullPages = scan.pages;
    this.scan = undefined;
    return book;
  }
}
