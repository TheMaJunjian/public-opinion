import { translate } from '../i18n/messages';
import type { ExportData } from '../api/client';
import { emptyMeetingIdentity, MAX_MEETING_BYTES } from './meetingIdentity';
import { readDeviceBatch, signDeviceBatch } from './meetingDevice';
import type { ModifiedMeetingEntry } from '@gonglun/core';
import type { GitCommentObservation, GitCommentOrigin } from './meetingNotice';
import { GitHubRequestError, githubRepositoryUrl, gitHubRequest, type GitMeetingDelta } from './gitMeetingTransport';
import { RequestTimeoutError } from './requestLifecycle';

export type GitMeetingCommentSource = { repository: string; issue: number; expectedMeetingId?: string };
export type GitMeetingCommentRoom = { id: string; baseHash: string; title: string; createdAt: string; issueCreatedAt?: string; path: string };
type Meeting = Pick<GitMeetingCommentRoom, 'id' | 'baseHash'>;
type Scope = { source: string; meetingId: string };
export type GitIssuePagePosition = { page: number; after?: string; before?: string };
type RestPage = GitIssuePagePosition & { since: string | null };
type Watermark = { time: string | null; ids: number[] };
export type GitMeetingCommentCursor = Scope & (
  | { mode: 'graphql'; after: string | null; time?: string | null; ids?: number[] }
  | { mode: 'rest'; time: string | null; ids: number[]; after?: string | null; next?: RestPage }
  | { mode: 'points'; page: number; offset: number; serviceSince?: string; after?: undefined }
);
type Saved = Scope & Watermark & { mode: 'rest' | 'graphql'; after: string | null; next?: RestPage };
type Page = { checkpoint: GitMeetingCommentCursor; hasMore: boolean };
export type GitMeetingReadPage = Page & { delta: GitMeetingDelta; gitComments?: GitCommentObservation[] };
type Comment = { id: number; nodeId?: string; body: unknown; authorId: unknown; login: unknown;
  createdAt: unknown; updatedAt: unknown; lastEditedAt?: string | null };
type CollectComment = (comment: Comment) => Promise<void>;
type CommentConnection = {
  nodes: { id: string; createdAt: string; updatedAt: string; lastEditedAt: string | null; fullDatabaseId: string;
    authorAssociation: string; body: string; author?: { databaseId?: number; login: string } }[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
};
type CommentQueryResult = {
  errors?: { type?: string; message?: string }[];
  data?: { repository?: { issue?: { comments?: CommentConnection; tail?: CommentConnection } } };
};

const issueMarker = '<!-- gonglun-git-discussion-v1 -->\n';
const commentMarker = '<!-- gonglun-git-entries-v1 -->\n';
const associations = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const validDate = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const utf8 = new TextEncoder();
const gitHubGraphQL = 'https://api.github.com/graphql';
const query = `query GonglunNewComments($owner: String!, $repo: String!, $issue: Int!, $after: String, $read: Boolean!, $tail: Boolean!) {
  repository(owner: $owner, name: $repo) {
    issue(number: $issue) {
      comments(first: 100, after: $after) @include(if: $read) {
        nodes { id body author { login ... on User { databaseId } } authorAssociation createdAt updatedAt lastEditedAt fullDatabaseId }
        pageInfo { hasNextPage endCursor }
      }
      tail: comments(last: 1) @include(if: $tail) {
        nodes { createdAt fullDatabaseId }
        pageInfo { endCursor }
      }
    }
  }
}`;

// GitHub retains at most 100 revisions per comment. Fetch only deletion markers
// and only for edited comments on the current page.
const editHistoryQuery = `query GonglunCommentEdits($ids: [ID!]!) {
  nodes(ids: $ids) { ... on IssueComment { id userContentEdits(first: 100) { nodes { deletedAt } } } }
}`;

export function gitMeetingCommentSource(issueUrl: string): GitMeetingCommentSource {
  let url: URL;
  try { url = new URL(issueUrl.trim()); } catch { throw new Error(translate('请输入完整的 GitHub Issue 讨论链接。')); }
  const match = /^\/([\w-]+)\/([\w.-]+)\/issues\/([1-9]\d*)\/?$/.exec(url.pathname);
  if (url.origin !== 'https://github.com' || url.username || url.password || !match || !isNumber(Number(match[3]))) {
    throw new Error(translate('请使用形如 https://github.com/组织名/仓库名/issues/1 的讨论链接。'));
  }
  const expectedMeetingId = url.hash.startsWith('#gonglun-') ? url.hash.slice(9) : undefined;
  if (expectedMeetingId !== undefined && !uuid.test(expectedMeetingId)) throw new Error(translate('无法识别这场讨论，邀请中的讨论编号无效。'));
  return { repository: githubRepositoryUrl(match[1] + '/' + match[2]), issue: Number(match[3]),
    ...(expectedMeetingId && { expectedMeetingId }) };
}

export function gitMeetingIssueUrl(source: GitMeetingCommentSource, invitationId?: string) {
  if (!isNumber(source.issue)) throw new Error(translate('GitHub 讨论编号无效。'));
  return githubRepositoryUrl(source.repository) + '/issues/' + source.issue + (invitationId ? '#gonglun-' + invitationId : '');
}

function apiUrl(repository: string) {
  return 'https://api.github.com/repos' + new URL(githubRepositoryUrl(repository)).pathname;
}

function markedJson(body: unknown, marker: string): unknown {
  if (typeof body !== 'string') return undefined;
  const text = body.replace('\r\n', '\n');
  if (!text.startsWith(marker)) return undefined;
  try { return JSON.parse(text.slice(marker.length)); } catch { return undefined; }
}

function roomMetadata(issue: Record<string, unknown>, number: number) {
  if (issue.number !== number || 'pull_request' in issue || !associations.has(String(issue.author_association))) {
    throw new Error(translate('请选择由仓库所有者、组织成员或协作者在公论中创建的 GitHub Issue。'));
  }
  const data = markedJson(issue.body, issueMarker);
  if (!isObject(data) || typeof data.meetingId !== 'string' || !uuid.test(data.meetingId) || typeof data.title !== 'string' ||
      !data.title.trim() || data.title.length > 200 || !validDate(data.createdAt) || new Date(data.createdAt).toISOString() !== data.createdAt) {
    throw new Error(translate('无法识别这场讨论，请检查 GitHub Issue 中的讨论信息。'));
  }
  return { meetingId: data.meetingId, title: data.title, createdAt: data.createdAt };
}

async function parseRoom(issue: Record<string, unknown>, number: number): Promise<GitMeetingCommentRoom> {
  const meta = roomMetadata(issue, number);
  const { id, baseHash } = await emptyMeetingIdentity(meta.meetingId);
  return { id, baseHash, title: meta.title, createdAt: meta.createdAt,
    ...(validDate(issue.created_at) && { issueCreatedAt: issue.created_at }), path: 'gonglun/discussion-' + number + '.jsonl' };
}

function nextPageLink(response: Response) {
  return /(?:^|,)\s*<([^>]+)>;\s*rel="next"/.exec(response.headers.get('Link') ?? '')?.[1];
}

function issueSummaries(data: unknown, searchedRepository?: string) {
  if (!Array.isArray(data)) throw new Error(translate('GitHub 返回的 Issue 列表无效。'));
  return data.flatMap(issue => {
    if (!isObject(issue) || 'pull_request' in issue || !isNumber(issue.number) || typeof issue.title !== 'string') return [];
    if (searchedRepository && (typeof issue.repository_url !== 'string' || issue.repository_url.toLowerCase() !== searchedRepository)) return [];
    let meetingId: string | undefined;
    try { meetingId = roomMetadata(issue, issue.number).meetingId; } catch { /* Ordinary Issues open on GitHub. */ }
    return [{ number: issue.number, title: issue.title, closed: issue.state === 'closed', meetingId }];
  });
}

type RepositoryIssuePage = { items: ReturnType<typeof issueSummaries>; nextPage: GitIssuePagePosition | null; partial?: boolean; searchLimit?: number };
const issuesPerPage = 50;
const issueSearchLimit = 1000;

function nextGitHubPage(response: Response, current: GitIssuePagePosition): GitIssuePagePosition | null {
  const link = nextPageLink(response);
  if (!link) return null;
  // GitHub can use a numeric repository path in Link. Keep requests on our selected
  // repository or search endpoint and take only the pagination fields from the link.
  const params = new URL(link, 'https://api.github.com').searchParams;
  const after = params.get('after'), before = params.get('before');
  const page = params.has('page') ? Number(params.get('page')) : current.page + 1;
  if (!isNumber(page) || (after && before) || (after && after === current.after) || (before && before === current.before)
    || (!after && !before && page <= current.page)) throw new Error(translate('GitHub 未返回有效的下一页位置，请重新读取列表。'));
  return { page, ...(after && { after }), ...(before && { before }) };
}

export async function listGitRepositoryIssues(repository: string, token: string, position: GitIssuePagePosition | number, signal: AbortSignal, search = ''): Promise<RepositoryIssuePage> {
  const repoApi = apiUrl(repository);
  const term = search.trim();
  const current = typeof position === 'number' ? { page: position } : position;
  const params = new URLSearchParams({ per_page: String(issuesPerPage), page: String(current.page) });
  if (current.after) params.set('after', current.after);
  if (current.before) params.set('before', current.before);
  if (!term) {
    const { response, data } = await gitHubRequest(repoApi + '/issues?state=all&' + params, token, signal);
    return { items: issueSummaries(data), nextPage: nextGitHubPage(response, current) };
  }
  if (/^#?\d+$/.test(term)) {
    const number = Number(term.replace(/^#/, ''));
    if (!isNumber(number)) return { items: [], nextPage: null };
    try {
      const { data } = await gitHubRequest(repoApi + '/issues/' + number, token, signal);
      if (!isObject(data) || data.number !== number) throw new Error(translate('GitHub 返回的 Issue 编号与请求不符。'));
      return { items: issueSummaries([data]), nextPage: null };
    } catch (error) {
      if (error instanceof GitHubRequestError && (error.status === 404 || error.status === 410)) return { items: [], nextPage: null };
      throw error;
    }
  }
  const keywords = term.split(/\s+/).map(word => JSON.stringify(word)).join(' ');
  const repo = new URL(githubRepositoryUrl(repository)).pathname.slice(1);
  params.set('q', 'repo:' + repo + ' is:issue in:title ' + keywords);
  try {
    const { response, data } = await gitHubRequest('https://api.github.com/search/issues?' + params, token, signal);
    if (!isObject(data)) throw new Error(translate('GitHub 返回的搜索结果无效。'));
    const nextPage = current.page * issuesPerPage < issueSearchLimit ? nextGitHubPage(response, current) : null;
    return { items: issueSummaries(data.items, repoApi), nextPage,
      ...(data.incomplete_results === true && { partial: true }),
      ...(Number(data.total_count) > issueSearchLimit && { searchLimit: issueSearchLimit }) };
  } catch (error) {
    if (error instanceof GitHubRequestError && error.status === 422) error.message = translate('GitHub 未接受这次搜索，请检查仓库访问权限或调整关键词。');
    throw error;
  }
}

export class GitIssueCreationUnconfirmed extends Error {
  constructor(readonly repository: string, createdNumber?: number) {
    super(createdNumber ? translate('GitHub 已创建 Issue #') + createdNumber + translate('。公论讨论需要由仓库所有者、组织成员或协作者创建。')
      : translate('GitHub 尚未确认新建结果。请先在仓库的 Issues 中查看，若讨论已创建，复制链接即可进入。'));
  }
}

export async function createGitMeetingCommentRoom(repository: string, title: string, token: string, signal: AbortSignal) {
  if (!token.trim()) throw new Error(translate('新建讨论需要有 Issues 写权限的 GitHub 账号。'));
  title = title.trim();
  if (!title || title.length > 200) throw new Error(translate('讨论名称应为 1 至 200 个字符。'));
  const data = { meetingId: crypto.randomUUID(), title, createdAt: new Date().toISOString() };
  const normalized = githubRepositoryUrl(repository);
  const body = issueMarker + JSON.stringify(data);
  let result: Awaited<ReturnType<typeof gitHubRequest>>;
  try {
    result = await gitHubRequest(apiUrl(normalized) + '/issues', token, signal, { title, body });
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof GitHubRequestError && error.status < 500 && error.status !== 408) throw error;
    throw new GitIssueCreationUnconfirmed(normalized);
  }
  const { response, data: issue } = result;
  signal.throwIfAborted();
  if (response.status !== 201 || !isObject(issue) || !isNumber(issue.number) || typeof issue.body !== 'string' ||
    issue.body.replace('\r\n', '\n') !== body) {
    throw new GitIssueCreationUnconfirmed(normalized);
  }
  if (!associations.has(String(issue.author_association))) throw new GitIssueCreationUnconfirmed(normalized, issue.number);
  return { source: { repository: normalized, issue: issue.number }, room: await parseRoom(issue, issue.number) };
}

export function gitMeetingCommentDocument(room: GitMeetingCommentRoom): ExportData {
  return { format: 'gonglun-view-3', formatVersion: 5, scope: { messageId: null, title: room.title }, exportedAt: room.createdAt,
    meeting: { version: 1, id: room.id, baseIds: [], baseHash: room.baseHash, nativeRelations: true }, messages: [], relations: [], users: [] };
}

function restoreCursor(value: unknown, scope: Scope): Saved | undefined {
  if (!isObject(value) || value.source !== scope.source || value.meetingId !== scope.meetingId) return;
  if (value.mode !== 'rest' && value.mode !== 'graphql') return;
  const { after = null, time = null, ids = [], next } = value;
  if (after !== null && (typeof after !== 'string' || !after) || time !== null && !validDate(time) ||
    !Array.isArray(ids) || !ids.every(isNumber)) return;
  const saved: Saved = { ...scope, mode: value.mode, after, time, ids: [...ids] };
  if (next !== undefined) {
    if (value.mode !== 'rest' || !isObject(next) || !isNumber(next.page) || next.page < 2 || next.since !== null && !validDate(next.since)) return;
    const { after, before } = next;
    if ((after !== undefined && (typeof after !== 'string' || !after)) ||
        (before !== undefined && (typeof before !== 'string' || !before)) || (after && before)) return;
    saved.next = { page: next.page, since: next.since, ...(after && { after }), ...(before && { before }) };
  }
  return saved;
}

// REST includes edited comments by updated_at. Replay the boundary second and
// retain every seen ID there so simultaneous updates do not hide new records.
function markSeen(mark: Watermark, at: string, id: number) {
  if (mark.time === null || at > mark.time) {
    mark.time = at;
    mark.ids = [];
  }
  if (mark.time === at && isNumber(id) && !mark.ids.includes(id)) mark.ids.push(id);
}

function covered(mark: Watermark, at: string, id: number) {
  return mark.time !== null && (at < mark.time || at === mark.time && mark.ids.includes(id));
}

export class GitMeetingComments {
  private readonly source: GitMeetingCommentSource;
  private readonly issueApi: string;
  private readonly token: string;
  private restOnly = false;
  constructor(source: GitMeetingCommentSource, token: string, private readonly githubUserId?: number) {
    this.source = gitMeetingCommentSource(gitMeetingIssueUrl(source, source.expectedMeetingId));
    this.issueApi = apiUrl(this.source.repository) + '/issues/' + this.source.issue;
    this.token = token.trim();
  }

  async open(signal: AbortSignal) {
    const { data: issue } = await gitHubRequest(this.issueApi, this.token, signal);
    if (!isObject(issue)) throw new Error(translate('GitHub 返回的讨论无效。'));
    const room = await parseRoom(issue, this.source.issue);
    if (this.source.expectedMeetingId && this.source.expectedMeetingId !== room.id)
      throw new Error(translate('无法识别这场讨论，Issue 中的编号与邀请不一致。'));
    const key = 'gonglun:git-room:' + gitMeetingIssueUrl(this.source);
    const pinned = localStorage.getItem(key);
    const identity = JSON.stringify([room.id, room.title, room.createdAt]);
    if (pinned && pinned !== room.id && pinned !== identity) throw new Error(translate('无法识别这场讨论，Issue 中的讨论信息已改变。'));
    localStorage.setItem(key, identity);
    return room;
  }

  async prepare(delta: GitMeetingDelta) {
    if (!isNumber(this.githubUserId)) throw new Error(translate('请先连接 GitHub 账号后发言。'));
    return signDeviceBatch(delta, gitMeetingIssueUrl(this.source), this.githubUserId);
  }

  async append(delta: GitMeetingDelta, signal: AbortSignal) {
    if (!this.token) throw new Error(translate('请先连接有 Issues 写权限的 GitHub 账号。'));
    if (!delta.entries.length) throw new Error(translate('本次没有需要发送的发言。'));
    const body = commentMarker + JSON.stringify(await this.prepare(delta));
    if (Array.from(body).length > 65536) throw new Error(translate('此条 GitHub 评论超过 65,536 个字符，请缩短正文或分开发送。'));
    const { response, data: item } = await gitHubRequest(this.issueApi + '/comments', this.token, signal, { body }).catch(error => {
      signal.throwIfAborted();
      if (error instanceof RequestTimeoutError || error instanceof TypeError)
        throw new Error(translate('GitHub 尚未确认这条发言。可先同步讨论，重试时会核对原记录。'), { cause: error });
      throw error;
    });
    if (response.status !== 201 || !isObject(item) || !isNumber(item.id) || typeof item.body !== 'string' ||
      item.body.replace('\r\n', '\n') !== body || !isObject(item.user) || item.user.id !== this.githubUserId) {
      throw new Error(translate('GitHub 未确认这条发言，请同步后重试。'));
    }
    if (!associations.has(String(item.author_association))) {
      throw new Error(translate('此账号需要成为仓库协作者或所属组织成员，发言才能进入公论讨论。'));
    }
  }

  async readSince(meeting: Meeting, stored: unknown, signal: AbortSignal, before?: string): Promise<GitMeetingReadPage> {
    const scope = { source: gitMeetingIssueUrl(this.source), meetingId: meeting.id };
    const previous = restoreCursor(stored, scope);
    const rows = new Map<string, GitMeetingDelta['entries'][number]>(), modified = new Map<string, ModifiedMeetingEntry>();
    const gitComments: GitCommentObservation[] = [];
    const editedNodes = new Map<string, GitCommentOrigin>();
    let bytes = 0, reachedCutoff = false;
    const cutoff = before ? Date.parse(before) : undefined;
    async function collect({ id, nodeId, body, authorId, login, createdAt, updatedAt, lastEditedAt }: Comment) {
      if (cutoff !== undefined) {
        if (!validDate(createdAt)) return;
        if (Date.parse(createdAt) >= cutoff) { reachedCutoff = true; return; }
        if (!validDate(updatedAt) || Date.parse(updatedAt) >= cutoff) return;
      }
      if (!isNumber(id) || !isNumber(authorId) || typeof login !== 'string' || !login.trim() || login.length > 200) return;
      const raw = markedJson(body, commentMarker);
      const origin: GitCommentOrigin = { url: scope.source + '#issuecomment-' + id };
      const seen: GitCommentObservation = { origin, entries: [], modified: [] };
      if (raw) {
        bytes += utf8.encode(String(body)).length;
        if (bytes > MAX_MEETING_BYTES) throw new Error(translate('此次新增讨论超过 32 MiB。'));
        const checked = await readDeviceBatch(raw, { meetingId: meeting.id, baseHash: meeting.baseHash }, scope.source, authorId);
        for (const e of checked.entries) {
          const entry = { ...e, speaker: login };
          rows.set(e.id, entry);
          seen.entries.push(entry);
        }
        for (const e of checked.modified ?? []) {
          const entry = { ...e, speaker: login };
          modified.set(e.id, entry);
          seen.modified.push(entry);
        }
      }
      const edited = lastEditedAt === undefined
        ? validDate(createdAt) && validDate(updatedAt) && Date.parse(updatedAt) > Date.parse(createdAt)
        : validDate(lastEditedAt);
      if (edited || seen.modified.length) {
        origin.edited = true;
        if (nodeId) editedNodes.set(nodeId, origin);
      }
      gitComments.push(seen);
    }
    let page: Page;
    if (this.token && !this.restOnly) {
      try { page = await this.readGraphQL(scope, previous, collect, signal); }
      catch (error) {
        if (!(error instanceof GitHubRequestError) || error.status !== 403 || error.retryAt) throw error;
        this.restOnly = true;
        page = await this.readRest(scope, previous, collect, signal);
      }
    } else page = await this.readRest(scope, previous, collect, signal);
    if (editedNodes.size) await this.readRedactions(editedNodes, signal);
    const delta: GitMeetingDelta = { format: 'gonglun-meeting-delta', version: 1, meetingId: meeting.id,
      baseHash: meeting.baseHash, entries: [...rows.values()], ...(modified.size && { modified: [...modified.values()] }) };
    return { delta, gitComments, ...page, hasMore: page.hasMore && !reachedCutoff };
  }

  private async readRedactions(origins: Map<string, GitCommentOrigin>, signal: AbortSignal) {
    type RevisionResult = { data?: { nodes?: ({ id: string; userContentEdits?: { nodes?: ({ deletedAt?: string | null } | null)[] } } | null)[] } };
    try {
      const { data } = await gitHubRequest<RevisionResult>(gitHubGraphQL, this.token, signal,
        { query: editHistoryQuery, variables: { ids: [...origins.keys()] } });
      for (const node of data?.data?.nodes ?? []) {
        const origin = node && origins.get(node.id);
        if (origin && node.userContentEdits?.nodes?.some(edit => validDate(edit?.deletedAt))) origin.redacted = true;
      }
    } catch {
      // A failed optional history lookup does not invalidate the signed discussion.
      signal.throwIfAborted();
    }
  }

  private async readGraphQL(scope: Scope, previous: Saved | undefined, collect: CollectComment,
    signal: AbortSignal): Promise<Page> {
    const [owner, repo] = new URL(this.source.repository).pathname.slice(1).split('/');
    let after = previous?.after ?? null;
    // A reader who joined anonymously has only REST's timestamp. Capture a
    // cursor at the Issue tail without downloading earlier comment bodies.
    const anchorOnly = previous?.mode === 'rest' && after === null && (previous.time !== null || !!previous.next);
    if (anchorOnly && previous.next) return this.readRest(scope, previous, collect, signal);
    const mark: Watermark = { time: previous?.time ?? null, ids: [...(previous?.ids ?? [])] };
    let canRecoverCursor = after !== null;
    for (;;) {
      const tail = anchorOnly || (after !== null && !mark.time);
      const { response, data: result } = await gitHubRequest<CommentQueryResult>(gitHubGraphQL, this.token, signal, { query,
        variables: { owner, repo, issue: this.source.issue, after, read: !anchorOnly, tail } });
      if (Array.isArray(result?.errors) && result.errors.length) {
        if (result.errors.some((e: { type?: string }) => e?.type === 'RATE_LIMITED')) {
          throw new GitHubRequestError(403, response, true);
        }
        if (result.errors.some((e: { type?: string }) => e?.type === 'FORBIDDEN')) throw new GitHubRequestError(403, response);
        if (canRecoverCursor && result.errors.some((e: { message?: string }) => /cursor/i.test(e?.message ?? ''))) {
          if (previous?.time) {
            return this.readRest(scope, { ...previous, mode: 'rest', after: null }, collect, signal);
          }
          // An older checkpoint may have only an invalidated opaque cursor.
          after = null;
          canRecoverCursor = false;
          continue;
        }
        throw new Error(translate('GitHub 未能读取讨论评论，请检查 Issue 链接和仓库权限。'));
      }
      const issue = result?.data?.repository?.issue;
      const anchor = issue?.tail;
      const anchorNode = anchor?.nodes?.[0];
      const anchorCursor = anchor?.pageInfo?.endCursor;
      const anchorTime = validDate(anchorNode?.createdAt) ? new Date(anchorNode.createdAt).toISOString() : null;
      const anchorId = Number(anchorNode?.fullDatabaseId);
      if (anchorOnly) {
        if (Array.isArray(anchor?.nodes) && !anchor.nodes.length && anchorCursor === null) {
          return { checkpoint: { ...scope, mode: 'graphql', after: null, ...mark }, hasMore: false };
        }
        if (!anchorTime || !isNumber(anchorId) || typeof anchorCursor !== 'string' || !anchorCursor) {
          return this.readRest(scope, previous, collect, signal);
        }
        if (covered(mark, anchorTime, anchorId)) {
          return { checkpoint: { ...scope, mode: 'graphql', after: anchorCursor, ...mark }, hasMore: false };
        }
        const page = await this.readRest(scope, previous, collect, signal);
        if (page.checkpoint.mode === 'rest' && !page.hasMore && covered(page.checkpoint, anchorTime, anchorId)) {
          page.checkpoint = { ...page.checkpoint, mode: 'graphql', after: anchorCursor };
        }
        return page;
      }
      const comments = issue?.comments;
      if (!Array.isArray(comments?.nodes) || typeof comments.pageInfo?.hasNextPage !== 'boolean') throw new Error(translate('GitHub 返回的评论分页无效。'));
      const { endCursor, hasNextPage } = comments.pageInfo;
      if ((hasNextPage || comments.nodes.length > 0) && (typeof endCursor !== 'string' || !endCursor || endCursor === after)) {
        throw new Error(translate('GitHub 未返回新的评论游标。'));
      }
      for (const node of comments.nodes) {
        if (validDate(node?.createdAt)) markSeen(mark, new Date(node.createdAt).toISOString(), Number(node.fullDatabaseId));
        if (associations.has(node?.authorAssociation)) await collect({ id: Number(node.fullDatabaseId), nodeId: node.id,
          body: node.body, authorId: node.author?.databaseId, login: node.author?.login,
          createdAt: node.createdAt, updatedAt: node.updatedAt, lastEditedAt: node.lastEditedAt });
      }
      if (hasNextPage || comments.nodes.length > 0) after = endCursor;
      // Upgrade an older cursor even if the room is quiet. Pin both representations
      // to the same comment so a concurrent append cannot move the REST cutoff.
      if (!mark.time && anchorTime && anchorCursor === after) markSeen(mark, anchorTime, anchorId);
      return { checkpoint: { ...scope, mode: 'graphql', after, ...mark }, hasMore: hasNextPage };
    }
  }

  // Public, signed-out readers cannot use GitHub GraphQL. GitHub REST's since
  // is second-precision, so replay the boundary second and filter by comment ID.
  private async readRest(scope: Scope, previous: Saved | undefined, collect: CollectComment, signal: AbortSignal): Promise<Page> {
    const url = new URL(this.issueApi + '/comments');
    url.searchParams.set('per_page', '100');
    const next = previous?.next;
    const since = next ? next.since : previous?.time ? new Date(Date.parse(previous.time) - 1000).toISOString() : null;
    if (since) url.searchParams.set('since', since);
    const position: GitIssuePagePosition = next ?? { page: 1 };
    url.searchParams.set('page', String(position.page));
    if (position.after) url.searchParams.set('after', position.after);
    if (position.before) url.searchParams.set('before', position.before);
    const mark: Watermark = { time: previous?.time ?? null, ids: [...(previous?.ids ?? [])] };
    const { response, data: items } = await gitHubRequest(url.href, this.token, signal);
    if (!Array.isArray(items)) throw new Error(translate('GitHub 返回的评论列表无效。'));
    for (const item of items) {
      if (!isObject(item) || !isNumber(item.id) || !validDate(item.created_at)) continue;
      const at = new Date(validDate(item.updated_at) ? item.updated_at : item.created_at).toISOString();
      if (!next && previous && covered(previous, at, item.id)) continue;
      markSeen(mark, at, item.id);
      if (associations.has(String(item.author_association)) && isObject(item.user))
        await collect({ id: item.id, body: item.body, authorId: item.user.id, login: item.user.login,
          createdAt: item.created_at, updatedAt: item.updated_at });
    }
    const following = nextGitHubPage(response, position);
    const checkpoint: GitMeetingCommentCursor = { ...scope, mode: 'rest', after: previous?.after ?? null, ...mark };
    if (following) checkpoint.next = { ...following, since };
    return { checkpoint, hasMore: !!following };
  }
}
