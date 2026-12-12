import { createHash } from 'node:crypto';
import { findPointJournal, gitDiscussionScope, GitPointAudit, positiveId,
  type CentralGitPolicy, type GitEvidenceRequest, type MeetingScope } from '@gonglun/core';
import { DomainError } from './db.js';
import type { GitLiveStore } from './git-live-store.js';

interface RepositoryAccess {
  repository: string; policy: CentralGitPolicy; user?: {id: number; login: string};
  member: boolean; isPublic: boolean; expires: number; request: GitEvidenceRequest;
}
export interface GitRoomAccess extends RepositoryAccess { issue: number; scope: MeetingScope }
type Cached<T> = {until: number; value: Promise<T>};
const earlyRefresh = 30_000;

class AccessCache<T> {
  private entries = new Map<string, Cached<T>>();
  private sweepAt = 0;
  get(key: string, load: (expires: number) => Promise<T>, ahead = 0): Promise<T> {
    const now = Date.now(), old = this.entries.get(key);
    if (old && old.until > now + ahead) return old.value;
    if (now >= this.sweepAt) {
      for (const [id, entry] of this.entries) if (entry.until <= now) this.entries.delete(id);
      this.sweepAt = now + 60_000;
    }
    const until = now + 240_000 + Math.floor(Math.random() * 60_000);
    const entry = {until, value: load(until).catch(error => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
      throw error;
    })};
    this.entries.delete(key);
    if (this.entries.size >= 20_000) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, entry);
    return entry.value;
  }
}

/** Bound simultaneous upstream requests during a join wave. Waiting also counts against the deadline. */
class GitHubRequests {
  private active = 0;
  private queue = new Set<() => void>();
  constructor(private readonly limit:number) {}
  async run<T>(signal: AbortSignal, request: () => Promise<T>) {
    signal.throwIfAborted();
    if (this.active >= this.limit) {
      if (this.queue.size >= 2048) throw new DomainError('GitHub 连接繁忙，请稍后重试。',503);
      await new Promise<void>((resolve,reject) => {
        const cancel = () => { this.queue.delete(start); reject(signal.reason); };
        const start = () => {
          this.queue.delete(start);
          signal.removeEventListener('abort',cancel);
          resolve();
        };
        this.queue.add(start);
        signal.addEventListener('abort',cancel,{once:true});
      });
    } else this.active++;
    try {
      signal.throwIfAborted();
      return await request();
    } finally {
      const next = this.queue.values().next().value;
      if (next) next();
      else this.active--;
    }
  }
}

export class GitLiveAccess {
  private sessions = new AccessCache<Omit<RepositoryAccess,'request'>>();
  private scopes = new AccessCache<MeetingScope>();
  private initialized = new AccessCache<void>();
  private publicJournals = new AccessCache<CentralGitPolicy>();
  private accounts = new AccessCache<{id:number; login:string}>();
  private requests = new GitHubRequests(32);
  // Each legacy audit holds an advisory lock in a PostgreSQL session. Keep the
  // rest of the pool available to normal readers and writers during imports.
  private imports = new GitHubRequests(2);
  constructor(private ledger: GitLiveStore) {}

  private get(credential: string|undefined, url: string, stop: AbortSignal, query?: object) {
    const deadline = AbortSignal.any([stop, AbortSignal.timeout(15_000)]);
    return this.requests.run(deadline, async () => {
      const response = await fetch(url, {redirect: 'error', method: query ? 'POST' : 'GET',
        headers: {Accept: 'application/vnd.github+json', ...(credential && {Authorization: 'Bearer ' + credential}),
          ...(query && {'Content-Type': 'application/json'})},
        ...(query && {body: JSON.stringify(query)}), signal: deadline});
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new DomainError(response.status === 404 ? '未找到讨论或缺少仓库权限。' : 'GitHub 尚未确认仓库访问权限。',
          [401,403,404,429].includes(response.status) ? response.status : 502);
      }
      return {data: await response.json(), response};
    });
  }

  async repository(repository: string, token: string, origin: string, archive = false, renew = false) {
    const identity = createHash('sha256').update(token).digest('hex');
    const ahead = renew ? earlyRefresh : 0;
    const endpoint = 'https://api.github.com', prefix = endpoint + '/repos/' + repository;
    const credential = token || process.env.GONGLUN_GITHUB_PUBLIC_READ_TOKEN;
    const get = (url: string, stop: AbortSignal, query?: object) => this.get(credential,url,stop,query);
    // Keep the credential-bearing closure scoped to this request. Only cache its verdict.
    const request: GitEvidenceRequest = (path, stop) => get(prefix + path, stop);
    const context = await this.sessions.get([origin, repository, identity, archive].join('/'), async expires => {
      const signal = new AbortController().signal;
      const [repo, user] = await Promise.all([get(prefix, signal), token && !archive ? this.accounts.get(identity, async () => {
        const {data} = await get(endpoint + '/user', signal);
        if (!positiveId(data?.id) || typeof data?.login !== 'string') throw new DomainError('无法验证 GitHub 账号。', 401);
        return {id:data.id,login:data.login};
      }) : undefined]);
      const isPublic = repo.data.private === false && (!repo.data.visibility || repo.data.visibility === 'public');
      if (!token && !isPublic) throw new DomainError('未找到公开讨论。', 404);
      if (!positiveId(repo.data.id) || repo.data.full_name?.toLowerCase() !== repository)
        throw new DomainError('仓库身份不匹配。', 409);
      const loadJournal = async () => {
        const policy = await findPointJournal(request, repo.data.id, signal);
        if (!policy?.service || policy.service.origin !== origin) throw new DomainError('请使用仓库登记的公论贡献点服务。', 409);
        return {...policy, service: policy.service};
      };
      // Only an explicitly public repository shares journal metadata. Each credential
      // still proves its own repository access, membership and private Issues access.
      const central = isPublic ? await this.publicJournals.get(origin + '/' + repo.data.id, loadJournal, ahead) : await loadJournal();
      let member = !!user && !!(repo.data.owner?.id === user.id || repo.data.permissions?.push || repo.data.permissions?.triage);
      if (user && !member) {
        for (let page = 1; !member; page++) {
          const rows = await get(endpoint + '/user/repos?affiliation=owner,collaborator,organization_member&per_page=100&page=' + page, signal);
          member = Array.isArray(rows.data) && rows.data.some((r: {id:number}) => r.id === repo.data.id);
          if (!rows.response.headers.get('link')?.includes('rel="next"')) break;
        }
        if (!member && repo.data.owner?.type === 'Organization') {
          const result = await get(endpoint + '/graphql', signal, {query:'query Membership($org:String!){organization(login:$org){viewerIsAMember}}',
            variables:{org:repo.data.owner.login}});
          member = result.data?.data?.organization?.viewerIsAMember === true;
        }
      }
      const initialize = () => this.ledger.initialize(central, async () => {
        const cutoff = Date.parse(central.service.since);
        const legacy: GitEvidenceRequest = async (path, stop) => {
          const result = await request(path, stop);
          if (path.startsWith('/issues/comments?') && Array.isArray(result.data)) {
            result.data = result.data.filter(row => Date.parse(row.created_at) <= cutoff);
            const headers = new Headers(result.response.headers);
            headers.set('date', new Date(cutoff).toUTCString());
            result.response = new Response(null, {headers});
          }
          return result;
        };
        return new GitPointAudit(central, repository, legacy).refresh(signal, true);
      });
      await this.initialized.get(repo.data.id + '/' + central.journalId + '/' + central.service.since,
        () => central.service.legacy ? this.imports.run(AbortSignal.timeout(15_000),initialize) : initialize());
      return {repository, policy:central, user, member, expires, isPublic};
    }, ahead);
    return {...context,request};
  }
  async room(access: RepositoryAccess, issue: number, renew = false): Promise<GitRoomAccess> {
    const scope = await this.scopes.get(access.policy.repositoryId + '/' + issue, async () => {
      const result = await access.request('/issues/' + issue, new AbortController().signal);
      const scope = await gitDiscussionScope(result.data, issue);
      if (!scope) throw new DomainError('不是有效的公论讨论。', 404);
      return scope;
    }, renew ? earlyRefresh : 0);
    return {...access, issue, scope};
  }

  renewPublic({repository, policy, issue, scope}: GitRoomAccess) {
    return async () => {
      const refreshed = await this.room(await this.repository(repository,'',policy.service.origin,false,true),issue,true);
      if (refreshed.policy.repositoryId !== policy.repositoryId || refreshed.policy.service.since !== policy.service.since ||
          refreshed.policy.journalId !== policy.journalId || refreshed.scope.meetingId !== scope.meetingId ||
          refreshed.scope.baseHash !== scope.baseHash) throw new DomainError('讨论已变化，请重新打开。',409);
      return refreshed.expires;
    };
  }
}
