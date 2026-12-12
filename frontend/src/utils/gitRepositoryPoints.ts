import { clockMarker, emptyPointsAccount, findPointJournal, GitPointAudit, historyPageSize, PointHistoryConflict, pointsLabel,
  pointsMarker, pointMember, positiveId, publicationId, type GitPointsPolicy, type MeetingDelta, type PointCheckpoint,
  type PointReceipt, type PointsAccount, type RecoveredPointProof } from '@gonglun/core';
import { githubRepositoryUrl, GitHubRequestError, gitHubRequest, type GitHubAccount } from './gitMeetingTransport';
import type { GitMeetingCommentCursor, GitMeetingCommentSource } from './gitMeetingComments';
import type { GitCommentObservation } from './meetingNotice';
import { GitLiveClient } from './gitLiveClient';
import { InvalidPointProofHead, pointProofScope, PointProofRace, readPointProofHead, readPointProofs, sameCheckpoint, sameProofHead,
  savePointProofs, type PointProofHead } from './gitPointProofs';

export type { GitPointsPolicy } from '@gonglun/core';
export class GitClockAccessError extends Error {}
type RepositoryAccess = { id: number; owner?: { id: number; login: string; type: string }; permissions?: { push?: boolean; triage?: boolean } };
export type ClockStatus = { client: GitRepositoryPoints; message: string; earned?: number; day?: string; waitSeconds?: number; duration?:number; failed?: boolean };
export type GitPointsView = { policy: GitPointsPolicy; client: GitRepositoryPoints; user?: GitHubAccount; member?:boolean;
  balance?: PointsAccount; latest?: PointReceipt; pending: number; clockStatus?: ClockStatus;
  recovered?: ReadonlyMap<number, RecoveredPointProof>; backupUnavailable?: boolean };
type AuditPin = Pick<GitPointsPolicy, 'repositoryId' | 'journal' | 'journalId' | 'service'> & { checkpoint?: PointCheckpoint; proof?: PointProofHead };
const pins = new Map<string, AuditPin>();
const pinKey = (repository: string) => 'gonglun:repository-points:verified:' + repository;
function pinFor(repository: string) {
  let pin = pins.get(repository);
  try {
    const stored = JSON.parse(localStorage.getItem(pinKey(repository)) ?? 'null') as AuditPin | null;
    if (stored && positiveId(stored.repositoryId) && positiveId(stored.journalId) && positiveId(stored.journal) &&
        (!pin || (stored.checkpoint?.count ?? 0) >= (pin.checkpoint?.count ?? 0))) pin = stored;
  } catch { /* In-memory verification still works without storage. */ }
  return pin;
}
function savePin(repository: string, pin: AuditPin) {
  pins.set(repository, pin);
  try { localStorage.setItem(pinKey(repository), JSON.stringify(pin)); return true; } catch { return false; }
}
const pendingRequests = new Map<string, string[]>();
let proofSession = new AbortController();

export function clearGitPointsSession() {
  proofSession.abort();
  proofSession = new AbortController();
  pendingRequests.clear();
  pins.clear();
  for (const key of Object.keys(localStorage))
    if (key.startsWith('gonglun:repository-points:verified:')) localStorage.removeItem(key);
  for (const key of Object.keys(sessionStorage))
    if (key.startsWith('gonglun:repository-points:')) sessionStorage.removeItem(key);
}

export class GitRepositoryPoints {
  live?:GitLiveClient;
  private readonly api: string;
  private audit?: GitPointAudit;
  private reviewing?: {full: boolean; done: Promise<void>};
  private verified = false;
  private backupUnavailable = false;
  private repairBackup = false;
  private readonly session = proofSession.signal;
  private access?: RepositoryAccess;
  private confirmedMember?: number;
  private timeAnchor?: { server: number; local: number };
  now() { return this.timeAnchor ? this.timeAnchor.server + performance.now() - this.timeAnchor.local : Date.now(); }
  private observeTime(response: Response) {
    const server = Date.parse(response.headers.get('date') ?? '');
    if (Number.isFinite(server)) this.timeAnchor = {server, local:performance.now()};
  }
  readonly source: GitMeetingCommentSource;
  constructor(source: GitMeetingCommentSource, private readonly token: string) {
    const repo = githubRepositoryUrl(source.repository);
    this.source = {...source, repository: repo};
    this.api = 'https://api.github.com/repos' + new URL(repo).pathname;
  }
  private readonly request = async (path: string, signal: AbortSignal) => {
    const result = await gitHubRequest(this.api + path, this.token, signal);
    this.observeTime(result.response);
    return result;
  };
  async policy(signal: AbortSignal): Promise<GitPointsPolicy | null> {
    signal = AbortSignal.any([signal, this.session]);
    const pin = pinFor(this.source.repository);
    if (!pin) {
      try { await this.request('/labels/' + pointsLabel, signal); }
      catch (error) { if (error instanceof GitHubRequestError && error.status === 404) return null; throw error; }
    }
    const {data: repo} = await gitHubRequest<RepositoryAccess>(this.api, this.token, signal);
    if (!positiveId(repo?.id) || pin && pin.repositoryId !== repo.id) throw new Error('GitHub 仓库编号已变化，贡献点核对已暂停。');
    const policy = await findPointJournal(this.request, repo.id, signal, pin);
    if (!policy) throw new Error('请在默认分支更新并运行贡献点工作流，完成计时 Issue 初始化后重新同步。');
    const known = this.live?.binding ?? pin?.service;
    if (known && (known.origin !== policy.service?.origin || known.since !== policy.service?.since))
      throw new Error('仓库登记的公论服务已改变，请检查仓库设置。');
    if(policy.service){
      this.live??=new GitLiveClient(this.source,policy.service,this.token);
      if (!pin?.service) savePin(this.source.repository, policy);
      return policy;
    }
    if (this.audit && this.audit.policy.journalId !== policy.journalId) throw new Error('计时 Issue 已变化，贡献点核对已暂停。');
    this.audit ??= new GitPointAudit(policy, new URL(this.source.repository).pathname.slice(1), this.request, this.source.issue);
    this.access = repo;
    signal.throwIfAborted();
    if (!pin && !pinFor(this.source.repository)) savePin(this.source.repository, policy);
    return policy;
  }
  get auditPages() { return this.audit?.fullPages ?? 0; }
  get recoveredProofs() { return this.audit?.recoveredProofs; }
  async refresh(signal: AbortSignal, full = false) {
    if(this.live){if(full)await this.live.balance(signal,true);return;}
    signal = AbortSignal.any([signal, this.session]);
    signal.throwIfAborted();
    const audit = this.audit;
    if (!audit) throw new Error('仓库计时 Issue 尚未核对。');
    const previous = this.reviewing;
    if (previous) {
      await previous.done;
      if (full && !previous.full) await this.refresh(signal, true);
      return;
    }
    const done = this.reviewEvidence(audit, full, signal).catch(error => {
      if (!(error instanceof PointProofRace)) throw error;
      signal.throwIfAborted();
      return this.reviewEvidence(audit, true, signal);
    }).catch(error => {
      this.verified = false;
      throw error;
    }).finally(() => { this.reviewing = undefined; });
    this.reviewing = {full, done};
    await done;
  }
  private async reviewEvidence(audit: GitPointAudit, full: boolean, signal: AbortSignal) {
    const repo = this.source.repository, scope = pointProofScope(repo, audit.policy);
    const prior = pinFor(repo);
    let stored: PointProofHead | undefined, writable = true;
    try { stored = await readPointProofHead(scope, signal); }
    catch (error) {
      signal.throwIfAborted();
      if (error instanceof InvalidPointProofHead) {
        if (!prior?.checkpoint) throw new PointHistoryConflict();
      } else writable = false;
    }
    const disk = stored?.checkpoint, pinned = prior?.checkpoint;
    if (disk && pinned && disk.count === pinned.count && disk.digest !== pinned.digest) throw new PointHistoryConflict();
    const expected = disk && disk.count > (pinned?.count ?? -1) ? disk : pinned;
    const proof = prior?.proof;
    const opening = !audit.checkpoint;
    let checkedCopy = false;
    // Only the previously pinned seal can authorize the contents of the local copy.
    // A fresh reader and the repository archive continue to verify GitHub directly.
    const readSaved = proof ? async (checkpoint: PointCheckpoint, stop: AbortSignal) => {
      if (proof.checkpoint.count > checkpoint.count ||
          (proof.checkpoint.count === checkpoint.count && proof.checkpoint.digest !== checkpoint.digest)) return;
      checkedCopy = true;
      this.repairBackup = true;
      const records = await readPointProofs(scope, proof, stop);
      if (!records) return;
      this.repairBackup = false;
      return { checkpoint: proof.checkpoint, records };
    } : undefined;
    await audit.refresh(signal, full, expected, readSaved);
    if (disk && pinned && disk.count !== pinned.count) await audit.verifyPrefix(disk.count < pinned.count ? disk : pinned, signal);
    const checkpoint = audit.checkpoint!;
    let nextProof = proof;
    if (writable) {
      try {
        // On reopening, rebuild a damaged copy from verified live data before extending it.
        if (opening && !checkedCopy && readSaved && stored && sameProofHead(stored, proof)) {
          try { await readSaved(stored.checkpoint, signal); } catch { signal.throwIfAborted(); }
        }
        const parent = !this.repairBackup && sameProofHead(stored, proof) ? stored : undefined;
        nextProof = await savePointProofs(scope, stored, parent, checkpoint, audit.verifiedEvidence, signal);
        this.repairBackup = false;
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof PointProofRace) throw error;
        writable = false;
      }
    }
    signal.throwIfAborted();
    const latest = pinFor(repo)?.checkpoint;
    if (!sameCheckpoint(latest, pinned) && !sameCheckpoint(latest, checkpoint)) throw new PointProofRace();
    const persisted = savePin(repo, { ...audit.policy, checkpoint, proof: nextProof });
    this.backupUnavailable = !writable || !persisted;
    this.verified = true;
  }
  private get book() {
    if (!this.audit || !this.verified) throw new Error('仓库贡献点尚未完成核对。');
    return this.audit.book;
  }
  async account(id: number, signal: AbortSignal) {
    if(this.live)return (await this.live.balance(signal)).account??emptyPointsAccount();
    signal.throwIfAborted();
    return this.book.accounts.get(id) ?? emptyPointsAccount();
  }
  async history(id: number, page: number, signal: AbortSignal) {
    if(this.live)return this.live.history(page,signal);
    signal.throwIfAborted();
    return this.book.histories.get(id)?.slice((page - 1) * historyPageSize, page * historyPageSize) ?? [];
  }
  async receipt(actor: number, id: string, signal: AbortSignal) {
    if(this.live)return (await this.live.receipt(id,signal))??undefined;
    signal.throwIfAborted();
    return this.book.receipts.get(actor + '/' + id);
  }
  private pending(policy: GitPointsPolicy, actor: number, change?: (ids: string[]) => string[]) {
    const key = ['gonglun:repository-points', policy.version, policy.repositoryId, policy.activatedAt, actor].join(':');
    let ids = pendingRequests.get(key) ?? [];
    try {
      const saved: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null');
      if (Array.isArray(saved) && saved.every(id => typeof id === 'string' && /^publish-[\da-f-]{36}$/.test(id))) ids = saved;
    } catch { /* Private browsing can disable session storage. */ }
    if (change) {
      ids = change(ids);
      pendingRequests.set(key, ids);
      try { sessionStorage.setItem(key, JSON.stringify(ids)); } catch { /* The open page retains pending requests. */ }
    }
    return ids;
  }
  async view(policy: GitPointsPolicy, user: GitHubAccount | undefined, signal: AbortSignal): Promise<GitPointsView> {
    const common = { policy, client: this, recovered: this.recoveredProofs, backupUnavailable: this.backupUnavailable,
      member:this.live?(await this.live.balance(signal)).member:undefined };
    if (!user) return { ...common, pending: 0 };
    const outstanding = this.pending(policy, user.id);
    let latest: PointReceipt | undefined;
    for (const id of outstanding) {
      const receipt = await this.receipt(user.id, id, signal);
      if (!receipt) continue;
      latest = receipt;
      this.pending(policy, user.id, ids => ids.filter(key => key !== id));
    }
    const balance = await this.account(user.id, signal);
    return { ...common, user, balance, latest, pending: this.pending(policy, user.id).length };
  }
  private async post(body: string, id: string, policy: GitPointsPolicy, actor: number, signal: AbortSignal) {
    if (Array.from(body).length > 65536) throw new Error('这次发言连同签名超过 65,536 个字符，请分开发送。');
    const { response, data } = await gitHubRequest<{ id: number; user: { id: number }; author_association: string; body: string }>(
      this.api + '/issues/' + this.source.issue + '/comments', this.token, signal, { body });
    if (response.status !== 201 || !positiveId(data?.id) || data.user?.id !== actor || data.body?.replace('\r\n', '\n') !== body)
      throw new Error('GitHub 尚未确认收到请求，请用同一份内容重试。');
    if (!pointMember(data.author_association)) throw new Error('此账号需要成为仓库成员才能提交记账请求。');
    this.pending(policy, actor, ids => [...new Set([...ids, id])]);
  }
  async publish(delta: MeetingDelta, policy: GitPointsPolicy, actor: number, signal: AbortSignal) {
    const fee = delta.entries.length * policy.fee;
    if (this.live && !(await this.live.balance(signal)).member) throw new Error('此账号只读，仓库成员可参与发言。');
    const balance = await this.account(actor, signal);
    if (balance.available < fee) throw new Error('可用贡献点不足。本次需要 ' + fee + ' 点，仓库余额为 ' + balance.available + ' 点，正在等待计时入账。');
    if (this.live) {
      const receipt = await this.live.publish(delta, fee, signal);
      this.pending(policy, actor, ids => [...new Set([...ids, receipt.id])]);
      if (!receipt.accepted) throw new Error('仓库未接受发言：' + receipt.reason);
      return;
    }
    await this.post(pointsMarker + JSON.stringify({ repositoryId: policy.repositoryId, fee, delta }), publicationId(delta), policy, actor, signal);
  }
  private async verifyClockMember(actor: number, repositoryId: number, signal: AbortSignal) {
    if (this.confirmedMember === actor) return;
    const repo = this.access;
    let member = repo?.owner?.id === actor || !!(repo?.permissions?.push || repo?.permissions?.triage);
    // This list includes explicit read-only collaborators. Reading a public repository on its own does not qualify.
    for (let page = 1; !member; page++) {
      const {data, response} = await gitHubRequest<{id:number}[]>('https://api.github.com/user/repos?per_page=100&page=' + page, this.token, signal);
      if (!Array.isArray(data)) throw new Error('GitHub 未返回账号的仓库列表。');
      member = data.some(entry => entry?.id === repositoryId);
      if (!/rel="next"/.test(response.headers.get('link') ?? '')) break;
    }
    if (!member && repo?.owner?.type === 'Organization') {
      const {data} = await gitHubRequest<{data?:{organization?:{viewerIsAMember?:boolean}}}>('https://api.github.com/graphql', this.token, signal,
        {query:'query ClockMembership($org:String!){organization(login:$org){viewerIsAMember}}',variables:{org:repo.owner.login}});
      member = data?.data?.organization?.viewerIsAMember === true;
    }
    if (!member) throw new GitClockAccessError('只读阅览。仓库成员或受邀协作者连接有 Issues 写权限的账号后可计时。');
    this.confirmedMember = actor;
  }
  hasSeenBeat(comment: number) { return this.audit?.hasSeen(comment) ?? false; }
  async clockBeat(policy: GitPointsPolicy, actor: number, round: number | null, signal: AbortSignal) {
    await this.verifyClockMember(actor, policy.repositoryId, signal);
    const body = clockMarker + JSON.stringify({repositoryId: policy.repositoryId, beat: crypto.randomUUID(), round});
    const {response, data} = await gitHubRequest<{id: number; user: {id: number; type: string}; created_at: string;
      updated_at: string; body: string; author_association: string}>(this.api + '/issues/' + policy.journal + '/comments', this.token, signal, {body});
    if (response.status !== 201 || !positiveId(data?.id) || data.user?.id !== actor || data.user.type !== 'User' ||
        data.body?.replace('\r\n','\n') !== body || data.created_at !== data.updated_at)
      throw new Error('GitHub 尚未确认成员计时记录。');
    if (!pointMember(data.author_association)) {
      this.confirmedMember = undefined;
      throw new GitClockAccessError('GitHub 未确认该账号是仓库成员。请检查协作者权限后刷新余额。');
    }
    const at = Date.parse(data.created_at);
    if (!positiveId(at)) throw new Error('GitHub 未返回计时时间。');
    this.timeAnchor = {server: at, local: performance.now()};
    return {at, comment: data.id};
  }
  async readPaid(meeting: {id: string; baseHash: string}, cursor: Extract<GitMeetingCommentCursor, {mode: 'points'}>, signal: AbortSignal, fullScan = false) {
    signal.throwIfAborted();
    if(this.live){
      const start=(cursor.page-1)*25+cursor.offset,rows=await this.live.messages(start,signal,fullScan);
      const delta:MeetingDelta={format:'gonglun-meeting-delta',version:1,meetingId:meeting.id,baseHash:meeting.baseHash,entries:[]};
      const gitComments:GitCommentObservation[]=[];
      for(const row of rows){
        if(row.delta.meetingId!==meeting.id||row.delta.baseHash!==meeting.baseHash)throw new Error('结算记录与当前讨论不匹配。');
        const entries=row.delta.entries.map(entry=>({...entry,speaker:row.login}));
        delta.entries.push(...entries);
        if(row.comment)gitComments.push({origin:{url:cursor.source+'#issuecomment-'+row.comment},entries,modified:[]});
      }
      const end=start+rows.length;
      return {delta,gitComments,hasMore:rows.length===100,checkpoint:{...cursor,serviceSince:this.live.binding.since,page:Math.floor(end/25)+1,offset:end%25}};
    }
    const batches = this.book.paid.get(this.source.issue) ?? [];
    const start = (cursor.page - 1) * 25 + cursor.offset, end = Math.min(cursor.page * 25, batches.length);
    if (start > end) throw new Error('已核对的发言数量发生变化，请重新同步。');
    const delta: MeetingDelta = {format: 'gonglun-meeting-delta', version: 1, meetingId: meeting.id, baseHash: meeting.baseHash, entries: []};
    const gitComments: GitCommentObservation[] = [];
    for (const batch of batches.slice(start, end)) {
      if (batch.delta.meetingId !== meeting.id || batch.delta.baseHash !== meeting.baseHash) throw new Error('仓库发言与讨论编号不匹配。');
      const entries = batch.delta.entries.map(row => ({...row, speaker: batch.login}));
      delta.entries.push(...entries);
      const restored = this.recoveredProofs?.get(batch.comment);
      gitComments.push({ origin: { url: cursor.source + '#issuecomment-' + batch.comment,
        ...(restored && { localProof: true, ...(restored.edited && { edited: true }) }) },
        entries, modified: [] });
    }
    return {delta, gitComments, hasMore: end < batches.length, checkpoint: {...cursor, page: Math.floor(end / 25) + 1, offset: end % 25}};
  }
}
