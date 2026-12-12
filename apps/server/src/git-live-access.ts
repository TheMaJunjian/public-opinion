import { createHash } from 'node:crypto';
import { findPointJournal, gitDiscussionScope, GitPointAudit, positiveId,
  type CentralGitPolicy, type GitEvidenceRequest, type MeetingScope } from '@gonglun/core';
import { DomainError } from './db.js';
import type { GitLiveStore } from './git-live-store.js';

interface RepositoryAccess {
  repository: string; policy: CentralGitPolicy; user?: {id: number; login: string};
  member: boolean; expires: number; request: GitEvidenceRequest;
}
export interface GitRoomAccess extends RepositoryAccess { issue: number; scope: MeetingScope }
type Cached<T> = {until: number; value: Promise<T>};

class AccessCache<T> {
  private entries = new Map<string, Cached<T>>();
  private sweepAt = 0;
  get(key: string, load: (expires: number) => Promise<T>): Promise<T> {
    const now = Date.now(), old = this.entries.get(key);
    if (old && old.until > now) return old.value;
    if (now >= this.sweepAt) {
      for (const [id, entry] of this.entries) if (entry.until <= now) this.entries.delete(id);
      this.sweepAt = now + 60_000;
    }
    const until = now + 240_000 + Math.floor(Math.random() * 60_000);
    const entry = {until, value: load(until).catch(error => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
      throw error;
    })};
    this.entries.set(key, entry);
    return entry.value;
  }
}

export class GitLiveAccess {
  private sessions = new AccessCache<RepositoryAccess>();
  private scopes = new AccessCache<MeetingScope>();
  private initialized = new AccessCache<void>();
  constructor(private ledger: GitLiveStore) {}

  repository(repository: string, token: string, origin: string, archive = false) {
    const identity = createHash('sha256').update(token).digest('hex');
    return this.sessions.get([origin, repository, identity, archive].join('/'), async expires => {
      const endpoint = 'https://api.github.com', prefix = endpoint + '/repos/' + repository;
      const signal = new AbortController().signal;
      const publicReader = !token && process.env.GONGLUN_GITHUB_PUBLIC_READ_TOKEN;
      const credential = token || publicReader;
      async function get(url: string, stop: AbortSignal, query?: object) {
        const response = await fetch(url, {redirect: 'error', method: query ? 'POST' : 'GET',
          headers: {Accept: 'application/vnd.github+json', ...(credential && {Authorization: 'Bearer ' + credential}),
            ...(query && {'Content-Type': 'application/json'})},
          ...(query && {body: JSON.stringify(query)}), signal: AbortSignal.any([stop, AbortSignal.timeout(15_000)])});
        if (!response.ok) throw new DomainError(response.status === 404 ? '未找到讨论或缺少仓库权限。' : 'GitHub 尚未确认仓库访问权限。',
          [401,403,404,429].includes(response.status) ? response.status : 502);
        return {data: await response.json(), response};
      }
      const request: GitEvidenceRequest = (path, stop) => get(prefix + path, stop);
      const [repo, account] = await Promise.all([get(prefix, signal), token && !archive ? get(endpoint + '/user', signal) : undefined]);
      if (publicReader && (repo.data.private !== false || repo.data.visibility && repo.data.visibility !== 'public'))
        throw new DomainError('未找到公开讨论。', 404);
      if (!positiveId(repo.data.id) || repo.data.full_name?.toLowerCase() !== repository)
        throw new DomainError('仓库身份不匹配。', 409);
      // Each credential must be able to read this journal, including private Issues.
      const policy = await findPointJournal(request, repo.data.id, signal);
      if (!policy?.service || policy.service.origin !== origin) throw new DomainError('请使用仓库登记的公论贡献点服务。', 409);
      const central = {...policy, service: policy.service}, user = account?.data;
      if (token && !archive && (!positiveId(user?.id) || typeof user?.login !== 'string')) throw new DomainError('无法验证 GitHub 账号。', 401);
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
      await this.initialized.get(repo.data.id + '/' + policy.journalId + '/' + central.service.since, () => this.ledger.initialize(central, async () => {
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
      }));
      return {repository, policy:central, request, user:user && {id:user.id, login:user.login}, member, expires};
    });
  }
  async room(access: RepositoryAccess, issue: number): Promise<GitRoomAccess> {
    const scope = await this.scopes.get(access.policy.repositoryId + '/' + issue, async () => {
      const result = await access.request('/issues/' + issue, new AbortController().signal);
      const scope = await gitDiscussionScope(result.data, issue);
      if (!scope) throw new DomainError('不是有效的公论讨论。', 404);
      return scope;
    });
    return {...access, issue, scope};
  }
}
