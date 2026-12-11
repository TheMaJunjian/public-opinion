import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { signDeviceBatch } from '../utils/meetingDevice';
import { createGitMeetingCommentRoom, GitMeetingComments, gitMeetingCommentDocument, gitMeetingCommentSource, gitMeetingIssueUrl } from '../utils/gitMeetingComments';
import { emptyMeetingIdentity, exportMeetingDelta, importMeetingDelta, reconcileMeetingRecords, restoreMeetingDocument } from '../utils/meetingExchange';
import { LocalDiscussion } from '../utils/localDiscussion';
import { authenticatedGitHubAccount } from '../utils/gitMeetingTransport';
import { listGitRepositoryIssues, type GitIssuePagePosition } from '../utils/gitMeetingComments';
import { REQUEST_TIMEOUT_MS } from '../utils/requestLifecycle';
import { gitCommentOrigin, meetingNotice } from '../utils/meetingNotice';
import { type GitMeetingDelta } from '../utils/gitMeetingTransport';

const issueUrl = 'https://github.com/team/meetings/issues/7';
const issueApi = 'https://api.github.com/repos/team/meetings/issues/7';
const graphql = 'https://api.github.com/graphql';
const source = { repository: 'https://github.com/team/meetings', issue: 7 };
const signal = new AbortController().signal;
const meetingId = '516b8c84-22ff-404c-a49f-a946f973c0e6';
const issueMarker = '<!-- gonglun-git-discussion-v1 -->\n';
const commentMarker = '<!-- gonglun-git-entries-v1 -->\n';
const date = '2026-11-27T01:00:00.000Z';
const meta = { meetingId, title: '测试讨论', createdAt: date };
const issue = { number: 7, author_association: 'OWNER', body: issueMarker + JSON.stringify(meta) };
const author = { id: 52, login: 'octocat' };
const basic = { speakerId: 'local:user:7242c665-9cab-405f-9958-46418537fe9e', speaker: author.login, at: date };
let first = { ...basic, type: 'text' as const, id: 'local:5532a0d8-f60b-4d39-a9b5-be1f569c8750', text: '一楼' };
let second = { ...basic, type: 'text' as const, id: 'local:9371bcae-02bf-4560-87f3-3960879f66fc', text: '雷电回复' };
let reply = { ...basic, type: 'reply' as const, id: 'local:99298933-b9f7-4279-98df-1270ad9232d3', source: second.id, targets: [first.id] };
let signed: GitMeetingDelta;
beforeAll(async () => {
  signed = await signDeviceBatch(await batch([first, second, reply]), issueUrl, author.id);
  [first, second, reply] = signed.entries as [typeof first, typeof second, typeof reply];
});
const json = (body: unknown, status = 200, headers?: HeadersInit) => new Response(JSON.stringify(body), { status, headers });

async function batch(entries: GitMeetingDelta['entries']): Promise<GitMeetingDelta> {
  const { baseHash } = await emptyMeetingIdentity(meetingId);
  return { format: 'gonglun-meeting-delta', version: 1, meetingId, baseHash, entries,
    ...(signed && { receipts: signed.receipts!.filter(r => entries.some(e => e.id === r.id)) }) };
}

function network() {
  const mock = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', mock);
  return mock;
}

const bodyFor = (d: GitMeetingDelta) => commentMarker + JSON.stringify(d);
const graphNode = (body: string, id = 1, at = date) =>
  ({ body, author: { databaseId: author.id, login: author.login }, authorAssociation: 'COLLABORATOR', createdAt: at, updatedAt: at, fullDatabaseId: String(id) });
const connection = (nodes: unknown[], endCursor: string | null, hasNextPage = false) =>
  json({ data: { repository: { issue: { comments: { nodes, pageInfo: { endCursor, hasNextPage } } } } } });
const restItem = (id: number, body: string, at = date) =>
  ({ id, body, created_at: at, updated_at: at, author_association: 'MEMBER', user: author });
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

it('recognizes a replaced Issue header from the shared invitation on a new device', async () => {
  const shared = gitMeetingCommentSource(gitMeetingIssueUrl(source, meetingId));
  expect(shared.expectedMeetingId).toBe(meetingId);
  network().mockResolvedValueOnce(json({ ...issue, body: issueMarker + JSON.stringify({ ...meta, meetingId: crypto.randomUUID() }) }));
  await expect(new GitMeetingComments(shared, '').open(signal)).rejects.toThrow('无法识别这场讨论');
});

it('creates a fresh room with only the Issue request and reconstructs the same discussion from its shared URL', async () => {
  const mock = network().mockImplementationOnce(async (_, init) => {
    const { title, body } = JSON.parse(String(init?.body));
    expect(title).toBe('测试讨论');
    return json({ ...issue, body: body.replace('\n', '\r\n') }, 201);
  });
  const made = await createGitMeetingCommentRoom('Team/Meetings', '  测试讨论  ', ' secret ', signal);
  expect(made.source).toEqual(source);
  expect(made.room.path).toBe('gonglun/discussion-7.jsonl');
  expect(mock.mock.calls[0][0]).toBe('https://api.github.com/repos/team/meetings/issues');
  expect(new Headers(mock.mock.calls[0][1]?.headers).get('Authorization')).toBe('Bearer secret');
  expect(gitMeetingCommentSource(issueUrl + '?share=1#issuecomment-123')).toEqual(source);
  expect(gitMeetingIssueUrl(source)).toBe(issueUrl);
  mock.mockResolvedValueOnce(json({ ...issue, body: JSON.parse(String(mock.mock.calls[0][1]?.body)).body }));
  const reopened = await new GitMeetingComments(source, '').open(signal);
  expect(reopened).toEqual(made.room);
  expect(gitMeetingCommentDocument(reopened)).toMatchObject({ scope: { title: meta.title }, messages: [],
    meeting: { id: reopened.id, baseHash: reopened.baseHash } });
});

it('rejects unrelated Issues, pull requests, arbitrary hosts, and invalid author associations', async () => {
  expect(() => gitMeetingCommentSource('https://github.com.evil.example/team/meetings/issues/7')).toThrow('链接');
  expect(() => new GitMeetingComments({ ...source, issue: 0 }, 'token')).toThrow('编号');
  const api = new GitMeetingComments(source, 'token');
  const mock = network().mockResolvedValueOnce(json({ ...issue, body: 'plain text' }))
    .mockResolvedValueOnce(json({ ...issue, pull_request: {} })).mockResolvedValueOnce(json({ ...issue, author_association: 'CONTRIBUTOR' }));
  await expect(api.open(signal)).rejects.toThrow('讨论信息');
  await expect(api.open(signal)).rejects.toThrow('Issue');
  await expect(api.open(signal)).rejects.toThrow('协作者');
  expect(mock.mock.calls.every(([url]) => url === issueApi)).toBe(true);
});

it('distinguishes a lost Issue creation acknowledgement from a rejected request', async () => {
  const mock = network().mockRejectedValueOnce(new TypeError('connection closed'))
    .mockResolvedValueOnce(json({}, 503))
    .mockResolvedValueOnce(new Response('{', { status: 201 }))
    .mockResolvedValueOnce(json({}, 422));
  const create = () => createGitMeetingCommentRoom(source.repository, '议题', 'token', signal);
  for (let i = 0; i < 3; i++) {
    await expect(create()).rejects.toMatchObject({ repository: source.repository, message: expect.stringContaining('查看') });
  }
  await expect(create()).rejects.toMatchObject({ status: 422 });
  expect(mock).toHaveBeenCalledTimes(4);
});

it('reports the existing Issue number when GitHub accepts a post by an account outside the repository team', async () => {
  const mock = network().mockImplementationOnce(async (_, init) => json({
    ...issue, body: JSON.parse(String(init?.body)).body, author_association: 'NONE',
  }, 201));
  await expect(createGitMeetingCommentRoom(source.repository, '议题', 'write', signal)).rejects.toMatchObject({
    repository: source.repository, message: expect.stringContaining('GitHub 已创建 Issue #7'),
  });
  expect(mock).toHaveBeenCalledOnce();
});

it('acknowledges one POST containing only the reply and link records, before any archive action', async () => {
  const delta = await batch([second, reply]);
  const api = new GitMeetingComments(source, 'write', author.id);
  const mock = network().mockImplementationOnce(async (url, init) => {
    expect(url).toBe(issueApi + '/comments');
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit', redirect: 'error' });
    const { body } = JSON.parse(String(init?.body));
    expect(JSON.parse(body.slice(commentMarker.length))).toEqual(delta);
    expect(body).not.toContain(first.text);
    return json({ id: 15, body: body.replace('\n', '\r\n'), author_association: 'MEMBER', user: author }, 201);
  });
  await api.append(delta, signal);
  expect(mock).toHaveBeenCalledTimes(1);
});

it('reads open and closed Issues, includes ordinary Issues and excludes pull requests', async () => {
  const mock = network().mockResolvedValue(json([
    { ...issue, title: '周会', state: 'closed' }, { number: 4, title: '问题', state: 'open' },
    { number: 5, title: 'PR', pull_request: {} },
  ], 200, { Link: '<https://api.github.com/repositories/42/issues?page=2>; rel="next"' }));
  const result = await listGitRepositoryIssues(source.repository, '', 1, signal);
  expect(result).toEqual({ nextPage: { page: 2 }, items: [{ number: 7, title: '周会', closed: true, meetingId },
    { number: 4, title: '问题', closed: false, meetingId: undefined }] });
  expect(String(mock.mock.calls[0][0])).toContain('/repos/team/meetings/issues?state=all');
});

it('reads every Issue in a large cursor-paginated repository, including those after a page containing only pull requests', async () => {
  const count = 10_057;
  const rows = Array.from({ length: count }, (_, index) => ({ number: count - index, title: '议题 ' + (count - index),
    state: index % 2 ? 'closed' : 'open', ...(index >= 50 && index < 100 && { pull_request: {} }) }));
  const cursor = (page: number) => 'offset+' + page + '/=';
  const mock = network().mockImplementation(async (url, init) => {
    const target = new URL(String(url));
    expect(target.origin + target.pathname).toBe('https://api.github.com/repos/team/meetings/issues');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer read');
    const page = Number(target.searchParams.get('page'));
    expect(target.searchParams.get('after')).toBe(page === 1 ? null : cursor(page));
    const next = new URL('https://api.github.com/repositories/42/issues');
    next.searchParams.set('page', String(page + 1));
    next.searchParams.set('after', cursor(page + 1));
    return json(rows.slice((page - 1) * 50, page * 50), 200, page * 50 < count ? { Link: '<' + next + '>; rel="next"' } : {});
  });
  const seen: number[] = [];
  let position: GitIssuePagePosition | null = { page: 1 };
  while (position) {
    const page = await listGitRepositoryIssues(source.repository, 'read', position, signal);
    expect(page.items.length).toBeLessThanOrEqual(50);
    if (position.page === 2) expect(page).toMatchObject({ items: [], nextPage: { page: 3, after: cursor(3) } });
    seen.push(...page.items.map(item => item.number));
    position = page.nextPage;
  }
  expect(seen).toEqual(rows.filter(row => !row.pull_request).map(row => row.number));
  expect(seen).toHaveLength(10_007);
  expect(mock).toHaveBeenCalledTimes(202);
});

it('searches titles across the selected repository and pages through matching Issues', async () => {
  const repository_url = 'https://api.github.com/repos/Team/Meetings';
  const result = { ...issue, repository_url, title: '周会 记录', state: 'closed' };
  const mock = network().mockResolvedValueOnce(json({ items: [result, { ...result, number: 9, pull_request: {} },
    { ...result, repository_url: 'https://api.github.com/repos/team/other' }], incomplete_results: false }, 200, {
    Link: '<https://api.github.com/search/issues?page=3>; rel="next"',
  }));
  const found = await listGitRepositoryIssues(source.repository, 'read', 2, signal, ' 周会 记录 ');
  const [url, init] = mock.mock.calls[0], endpoint = new URL(String(url));
  expect(endpoint.origin + endpoint.pathname).toBe('https://api.github.com/search/issues');
  expect(endpoint.searchParams.get('q')).toBe('repo:team/meetings is:issue in:title "周会" "记录"');
  expect(endpoint.searchParams.get('page')).toBe('2');
  expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer read');
  expect(found).toEqual({ items: [{ number: 7, title: '周会 记录', closed: true, meetingId }], nextPage: { page: 3 } });
});

it('flags a broad title search on its first page and stops at the 1,000-result GitHub search boundary', async () => {
  network().mockResolvedValueOnce(json({ items: [], total_count: 3200 }, 200, { Link: '<https://api.github.com/search/issues?page=2>; rel="next"' }))
    .mockResolvedValueOnce(json({ items: [], total_count: 3200 }, 200, { Link: '<https://api.github.com/search/issues?page=21>; rel="next"' }));
  expect(await listGitRepositoryIssues(source.repository, '', 1, signal, '问题')).toMatchObject({ nextPage: { page: 2 }, searchLimit: 1000 });
  expect(await listGitRepositoryIssues(source.repository, '', 20, signal, '问题')).toMatchObject({ nextPage: null, searchLimit: 1000 });
});

it('looks up bare or prefixed numbers directly, treating missing Issues and pull requests as no match', async () => {
  const mock = network().mockResolvedValueOnce(json({ ...issue, title: '周会' })).mockResolvedValueOnce(json({}, 404))
    .mockResolvedValueOnce(json({ ...issue, number: 12, title: 'PR', pull_request: {} })).mockResolvedValueOnce(json({}, 403));
  const lookup = (query: string) => listGitRepositoryIssues(source.repository, '', 1, signal, query);
  expect(await lookup('#7')).toMatchObject({ items: [{ number: 7, meetingId }], nextPage: null });
  for (const query of ['42', '12']) expect(await lookup(query)).toEqual({ items: [], nextPage: null });
  await expect(lookup('7')).rejects.toMatchObject({ status: 403 });
  expect(mock.mock.calls.map(([url]) => url)).toEqual([issueApi, issueApi.replace(/7$/, '42'), issueApi.replace(/7$/, '12'), issueApi]);
});

it('round-trips account-signed workbench messages, fragment references and membership across devices', async () => {
  const mock = network().mockResolvedValueOnce(json(author));
  const account = await authenticatedGitHubAccount('personal-token', signal);
  expect(mock.mock.calls[0][0]).toBe('https://api.github.com/user');
  const start = { ...gitMeetingCommentDocument({ ...await emptyMeetingIdentity(meetingId), title: '讨论', path: '', createdAt: date }), meetingIntegrity: 1 as const };
  const writer = new GitMeetingComments(source, 'personal-token', account.id);
  const draft = new LocalDiscussion(start, { id: account.speakerId, username: account.login, createdAt: date });
  const text = await draft.createMessage('root', { content: '阅读片段' });
  const target = { kind: 'message' as const, messageId: text.id };
  await draft.createRelation('root', { relationType: 'REFERENCE', targetRefs: [{
    ...target, reference: { messageId: text.id, partId: 'body', range: { start: 0, end: 2 } },
  }], payload: { label: text.id } });
  await draft.createRelation('root', { relationType: 'CLASSIFY', targetRefs: [target], payload: { title: '资料' } });
  await draft.createRelation('root', { relationType: 'TAG', targetRefs: [target], payload: { label: '重要' } });
  await draft.createRelation('root', { relationType: 'ATTENTION', targetRefs: [target], payload: { subType: 'YES' } });
  await draft.createRelation('root', { relationType: 'CORRECT', targetRefs: [{
    ...target, reference: { messageId: text.id, revision: 1, partId: 'body', path: ['text'] },
  }], payload: { correctionKind: 'TEXT', correctionContent: '更正后的片段' } });
  for (const relationType of ['AGREE', 'ANNOTATION', 'NOTIFY', 'PROPOSAL', 'DELEGATION', 'CODE_CHANGE', 'OPERATIONS']) {
    await draft.createRelation('root', { relationType, targetRefs: [target], payload: { content: '讨论内容' } });
  }
  let delta!: GitMeetingDelta;
  await draft.commit(async data => { delta = await exportMeetingDelta(data); });
  let body = '';
  mock.mockImplementationOnce(async (_, init) => {
    body = JSON.parse(String(init?.body)).body;
    return json({ id: 20, body, author_association: 'OWNER', user: author }, 201);
  });
  await writer.append(delta, signal);
  const reader = new GitMeetingComments(source, '');
  mock.mockResolvedValueOnce(json([{ ...restItem(20, body), user: { ...author, id: 53 } }]))
    .mockResolvedValueOnce(json([{ ...restItem(20, body), user: { ...author, login: 'renamed-account' } }]));
  expect((await reader.readSince(start.meeting!, undefined, signal)).delta.entries).toHaveLength(0);
  const read = await reader.readSince(start.meeting!, undefined, signal);
  const saved = await restoreMeetingDocument(reconcileMeetingRecords(start, read.delta, start).data);
  expect(saved.messages.map(row => row.authorId)).toEqual(Array(delta.entries.length).fill(account.speakerId));
  expect(saved.users?.find(user => user.id === account.speakerId)?.username).toBe('renamed-account');
  expect(saved.messages.every(row => row.author === 'renamed-account')).toBe(true);
  const acceptedId = saved.messages.find(row => row.kind === 'TEXT')!.id;
  expect(acceptedId).not.toBe(text.id);
  expect(saved.relations.find(row => row.relationType === 'REFERENCE')).toMatchObject({ payload: { label: text.id },
    targetRefs: [{ reference: { messageId: acceptedId, partId: 'body', range: { start: 0, end: 2 } } }] });
  const groupId = saved.relations.find(row => row.relationType === 'CLASSIFY')!.id;
  const member = saved.relations.find(row => row.relationType === 'JOIN')!;
  expect(member).toMatchObject({ sourceMessageId: groupId, payload: { membershipHistory: { id: member.id, memberId: acceptedId, parentId: groupId } } });
  expect(saved.tagCounts?.[acceptedId]).toEqual({ TAG: 1, 重要: 1 });
  expect(saved.attentionUsers?.[acceptedId]).toEqual([account.speakerId]);
  expect(saved.relations.find(row => row.relationType === 'CORRECT')).toMatchObject({
    payload: { correctionBeforeContent: '阅读片段', correctionAfterContent: '更正后的片段' },
    targetRefs: [{ reference: { messageId: acceptedId, revision: 1, path: ['text'] } }],
  });
  expect(saved.messages.find(row => row.relationType === 'PROPOSAL')?.kind).toBe('GOVERNANCE');
  expect(new Set((await exportMeetingDelta(saved)).entries)).toEqual(new Set(read.delta.entries));
});

it('uses authenticated REST when GraphQL is forbidden and keeps rate-limit backoff separate', async () => {
  const mock = network().mockResolvedValueOnce(json({ errors: [{ type: 'FORBIDDEN' }] }))
    .mockResolvedValueOnce(json([restItem(11, bodyFor(await batch([first])))]))
    .mockResolvedValueOnce(json([]));
  const meeting = await emptyMeetingIdentity(meetingId);
  const reader = new GitMeetingComments(source, 'read');
  const page = await reader.readSince(meeting, undefined, signal);
  expect(page.delta.entries).toEqual([first]);
  await reader.readSince(meeting, page.checkpoint, signal);
  expect(mock.mock.calls.filter(([url]) => url === graphql)).toHaveLength(1);
  expect(new Headers(mock.mock.calls[1][1]?.headers).get('Authorization')).toBe('Bearer read');
});

it('rejects a post whose body or author association the read path will not accept', async () => {
  const api = new GitMeetingComments(source, 'write', author.id);
  const delta = await batch([first]);
  network().mockResolvedValueOnce(json({ id: 13, body: 'different', author_association: 'OWNER' }, 201))
    .mockImplementationOnce(async (_, init) => json({ id: 14, ...JSON.parse(String(init?.body)), author_association: 'NONE', user: author }, 201))
    .mockResolvedValueOnce(json({}, 403));
  await expect(api.append(delta, signal)).rejects.toThrow('未确认');
  await expect(api.append(delta, signal)).rejects.toThrow('仓库协作者');
  await expect(api.append(delta, signal)).rejects.toThrow('Issues');
});

it('releases an unacknowledged POST at its deadline, including a stalled response body', async () => {
  const api = new GitMeetingComments(source, 'write', author.id);
  const delta = await batch([first]);
  let started!: () => void;
  const reading = new Promise<void>(resolve => { started = resolve; });
  network().mockImplementationOnce(async () => {
    started();
    return new Response(new ReadableStream(), { status: 201 });
  });
  vi.useFakeTimers();
  try {
    const failure = expect(api.append(delta, signal)).rejects.toThrow('GitHub 尚未确认');
    await reading;
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    await failure;
  } finally { vi.useRealTimers(); }
});

it('reconnects using the saved cursor, reads every new page and keeps the cursor on an empty poll', async () => {
  const api = new GitMeetingComments(source, 'token');
  const mock = network().mockResolvedValueOnce(json(issue))
    .mockResolvedValueOnce(connection([graphNode(bodyFor(await batch([first])))], 'old'));
  const room = await api.open(signal);
  const start = await api.readSince(room, undefined, signal);
  const local = await importMeetingDelta(gitMeetingCommentDocument(room), start.delta);
  const mobile = new GitMeetingComments(source, 'phone-token');
  const newBody = bodyFor(await batch([second, reply]));
  mock.mockResolvedValueOnce(connection([graphNode(newBody)], 'new', true))
    .mockResolvedValueOnce(connection([graphNode(newBody)], 'retry'))
    .mockResolvedValueOnce(connection([], null));
  const change = await mobile.readSince(room, JSON.parse(JSON.stringify(start.checkpoint)), signal);
  expect(change.delta.entries.map(e => e.id)).toEqual([second.id, reply.id]);
  expect(change.hasMore).toBe(true);
  const result = await importMeetingDelta(local.data, change.delta);
  expect(result.added).toBe(2);
  expect(result.data.relations[0]).toMatchObject({ sourceMessageId: second.id });
  const retry = await mobile.readSince(room, change.checkpoint, signal);
  expect(retry.hasMore).toBe(false);
  expect((await importMeetingDelta(result.data, retry.delta)).added).toBe(0);
  const empty = await mobile.readSince(room, retry.checkpoint, signal);
  expect(empty.checkpoint).toEqual(retry.checkpoint);
  expect(empty.delta.entries).toEqual([]);
  expect(mock.mock.calls.slice(1).map(([url, init]) => {
    expect(url).toBe(graphql);
    return JSON.parse(String(init?.body)).variables.after;
  })).toEqual([null, 'old', 'new', 'retry']);
});

it('ignores hand-written, malformed, edited, outsider and wrong-room comments without losing subsequent valid messages', async () => {
  const delta = await batch([first]);
  const deviceOnly = await signDeviceBatch({ ...delta, receipts: undefined }, issueUrl);
  const good = graphNode(bodyFor(delta));
  network().mockResolvedValueOnce(connection([graphNode('普通评论'), graphNode(commentMarker + '{'),
    graphNode(bodyFor({ ...delta, meetingId: 'other' })), graphNode(bodyFor({ ...delta, entries: [{ ...first, text: '' }] })),
    graphNode(bodyFor({ ...delta, receipts: undefined })), graphNode(bodyFor(deviceOnly)), { ...good, authorAssociation: 'NONE' },
    { ...good, author: null }, { ...good, lastEditedAt: date }, good], 'end'));
  const read = await new GitMeetingComments(source, 'read').readSince({ id: meetingId, baseHash: delta.baseHash }, {}, signal);
  expect(read.delta.entries).toEqual([first]);
  expect(read.delta.modified).toMatchObject([{ id: first.id, currentText: '' }]);
});

it('reads only comments last updated before the ledger activation, for both members and anonymous readers', async () => {
  const before = '2026-11-27T02:00:00.000Z', meeting = await emptyMeetingIdentity(meetingId);
  const old = bodyFor(await batch([first])), changed = bodyFor(await batch([second]));
  network().mockResolvedValueOnce(connection([graphNode(old), {...graphNode(changed), updatedAt:before}], 'c'))
    .mockResolvedValueOnce(json([restItem(1, old), {...restItem(2, changed), updated_at:before}]));
  for (const token of ['member', '']) {
    const read = await new GitMeetingComments(source, token).readSince(meeting, undefined, signal, before);
    expect(read.delta.entries).toEqual([first]);
  }
});

it('never uses a different room’s cursor and can recover an invalidated cursor once', async () => {
  const api = new GitMeetingComments(source, 'read');
  const meeting = await emptyMeetingIdentity(meetingId);
  const cursor = { mode: 'graphql', after: 'old', meetingId, source: issueUrl };
  const mock = network().mockResolvedValueOnce(connection([], null)).mockResolvedValueOnce(json({ errors: [{ message: 'Invalid cursor' }] }))
    .mockResolvedValueOnce(connection([], null));
  await api.readSince(meeting, { ...cursor, source: issueUrl + '3' }, signal);
  await api.readSince(meeting, cursor, signal);
  expect(mock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).variables.after)).toEqual([null, 'old', null]);
});

it('preserves a rate-limit retry time, rejects partial pages and reports changed immutable record IDs', async () => {
  const meeting = await emptyMeetingIdentity(meetingId);
  network().mockResolvedValueOnce(json({ errors: [{ type: 'RATE_LIMITED' }], data: {} }))
    .mockResolvedValueOnce(connection([], null, true))
    .mockResolvedValueOnce(connection([graphNode(bodyFor(await batch([{ ...first, text: '冲突' }])))], 'end'));
  const api = new GitMeetingComments(source, 'token');
  await expect(api.readSince(meeting, undefined, signal)).rejects.toMatchObject({ status: 403, retryAt: expect.any(Number) });
  await expect(api.readSince(meeting, undefined, signal)).rejects.toThrow('新的评论游标');
  expect((await api.readSince(meeting, undefined, signal)).delta.modified).toMatchObject([{ id: first.id, currentText: '冲突' }]);
});

it('links the whole edited batch to its real comment and preserves confirmed redactions across anonymous reads', async () => {
  const meeting = await emptyMeetingIdentity(meetingId);
  const start = gitMeetingCommentDocument({ ...meeting, title: '测试', createdAt: date, path: '' });
  const id = 45_000_000_001, url = issueUrl + '#issuecomment-' + id;
  const later = '2026-11-27T01:00:05.000Z';
  const wire = await batch([{ ...first, text: '改写的正文' }, second, reply]);
  const body = bodyFor(wire);
  const mock = network().mockResolvedValueOnce(connection([{
    ...graphNode(body, id), id: 'comment-node', lastEditedAt: date, updatedAt: date,
    url: 'https://example.com/wrong',
  }], 'end')).mockResolvedValueOnce(json({ data: { nodes: [{ id: 'comment-node',
    userContentEdits: { nodes: [{ deletedAt: null }, { deletedAt: later }] } }] } }));
  const page = await new GitMeetingComments(source, 'read').readSince(meeting, undefined, signal);
  expect(JSON.parse(String(mock.mock.calls[1][1]?.body)).variables).toEqual({ ids: ['comment-node'] });
  const saved = reconcileMeetingRecords(start, { ...page.delta, gitComments: page.gitComments }).data;
  expect(saved.messages.map(gitCommentOrigin)).toEqual(Array(3).fill({ url, edited: true, redacted: true }));
  expect(meetingNotice(saved.messages.find(row => row.id === first.id)!)).toMatchObject({ state: 'modified', record: { currentText: '改写的正文' } });
  expect(saved.relations).toHaveLength(1);
  const restored = await restoreMeetingDocument(JSON.parse(JSON.stringify(saved)));
  mock.mockResolvedValueOnce(json([{ ...restItem(id, body), updated_at: later }]));
  const rest = await new GitMeetingComments(source, '').readSince(meeting, undefined, signal);
  const refreshed = reconcileMeetingRecords(restored, { ...rest.delta, gitComments: rest.gitComments }, restored).data;
  expect(refreshed.messages.map(gitCommentOrigin)).toEqual(saved.messages.map(gitCommentOrigin));
  expect((await exportMeetingDelta(refreshed)).entries).toEqual(expect.arrayContaining([second, reply]));
  expect(JSON.stringify(await exportMeetingDelta(refreshed))).not.toContain('#issuecomment-');
  expect(mock).toHaveBeenCalledTimes(3);
});

it('recognizes a GitHub edit that preserves the signature without attributing a redaction to a failed lookup', async () => {
  const meeting = await emptyMeetingIdentity(meetingId);
  const body = bodyFor(await batch([first]));
  const mock = network().mockResolvedValueOnce(connection([{
    ...graphNode(body, 81), id: 'edited', lastEditedAt: date,
  }, { ...graphNode(bodyFor(await batch([second])), 82), id: 'unchanged', lastEditedAt: null,
    updatedAt: '2026-11-27T01:01:00.000Z' }], 'end')).mockResolvedValueOnce(json({}, 403));
  const page = await new GitMeetingComments(source, 'read').readSince(meeting, undefined, signal);
  expect(page.delta.entries).toEqual([first, second]);
  expect(page.delta.modified).toBeUndefined();
  expect(page.gitComments?.map(comment => comment.origin)).toEqual([
    { url: issueUrl + '#issuecomment-81', edited: true }, { url: issueUrl + '#issuecomment-82' },
  ]);
  expect(JSON.parse(String(mock.mock.calls[1][1]?.body)).variables.ids).toEqual(['edited']);
});

it('keeps the original link across a retried post and recognizes an erased entry within the REST timestamp second', async () => {
  const meeting = await emptyMeetingIdentity(meetingId), reader = new GitMeetingComments(source, '');
  const start = gitMeetingCommentDocument({ ...meeting, title: '测试', createdAt: date, path: '' });
  const mock = network().mockResolvedValueOnce(json([restItem(21, bodyFor(await batch([first, second])))]))
    .mockResolvedValueOnce(json([restItem(22, bodyFor(await batch([{ ...first, text: '改写副本' }])))]))
    .mockResolvedValueOnce(json([restItem(21, bodyFor(await batch([second])))]));
  const page = await reader.readSince(meeting, undefined, signal);
  const saved = reconcileMeetingRecords(start, { ...page.delta, gitComments: page.gitComments }).data;
  const copy = await reader.readSince(meeting, page.checkpoint, signal);
  expect(reconcileMeetingRecords(saved, { ...copy.delta, gitComments: copy.gitComments }).data).toBe(saved);
  const full = await reader.readSince(meeting, undefined, signal);
  const checked = reconcileMeetingRecords(saved, { ...full.delta, gitComments: full.gitComments }, saved).data;
  const erased = checked.messages.find(row => row.id === first.id)!;
  expect(meetingNotice(erased)).toMatchObject({ state: 'modified' });
  expect(checked.messages.map(gitCommentOrigin)).toEqual(Array(2).fill({ url: issueUrl + '#issuecomment-21', edited: true }));
  expect((await exportMeetingDelta(checked)).entries).toEqual([second]);
  expect(mock).toHaveBeenCalledTimes(3);
});

it('uses paginated anonymous REST with a one-second overlap and disambiguates simultaneous comments by ID', async () => {
  const meeting = await emptyMeetingIdentity(meetingId);
  const a = restItem(1, bodyFor(await batch([first])));
  const b = restItem(2, bodyFor(await batch([second, reply])));
  const mock = network().mockResolvedValueOnce(json([a])).mockResolvedValueOnce(json([a], 200, {
    Link: '<https://untrusted.example/p?page=2&after=next%2B%2F%3D>; rel="next"',
  }))
    .mockResolvedValueOnce(json([b]));
  const api = new GitMeetingComments(source, '');
  const old = await api.readSince(meeting, undefined, signal);
  const boundary = await api.readSince(meeting, old.checkpoint, signal);
  expect(boundary.delta.entries).toEqual([]);
  expect(boundary.hasMore).toBe(true);
  const read = await api.readSince(meeting, JSON.parse(JSON.stringify(boundary.checkpoint)), signal);
  expect(new URL(String(mock.mock.calls[2][0])).searchParams.get('after')).toBe('next+/=');
  expect(read.hasMore).toBe(false);
  expect(read.delta.entries).toEqual([second, reply]);
  expect(read.checkpoint).toMatchObject({ mode: 'rest', ids: [1, 2] });
  for (const [url, init] of mock.mock.calls.slice(1)) {
    const target = new URL(String(url));
    expect(target.origin + target.pathname).toBe(issueApi + '/comments');
    expect(target.searchParams.get('since')).toBe('2026-11-27T00:59:59.000Z');
    expect(new Headers(init?.headers).has('Authorization')).toBe(false);
  }
});

it('restores signed-in progress anonymously after a reload and keeps its GraphQL position when signing back in', async () => {
  const meeting = await emptyMeetingIdentity(meetingId);
  const oldId = 45_000_000_001, newId = oldId + 1;
  const oldBody = bodyFor(await batch([first])), newBody = bodyFor(await batch([second, reply]));
  const mock = network().mockResolvedValueOnce(connection([graphNode(oldBody, oldId)], 'signed-in'))
    .mockResolvedValueOnce(json([restItem(oldId, oldBody), restItem(newId, newBody)]))
    .mockResolvedValueOnce(connection([graphNode(newBody, newId)], 'latest'));
  const old = await new GitMeetingComments(source, 'desktop').readSince(meeting, undefined, signal);
  expect(old.checkpoint).toMatchObject({ after: 'signed-in', time: date, ids: [oldId] });
  const mobile = await new GitMeetingComments(source, '').readSince(meeting, JSON.parse(JSON.stringify(old.checkpoint)), signal);
  expect(mobile.delta.entries).toEqual([second, reply]);
  expect(mobile.checkpoint).toMatchObject({ mode: 'rest', after: 'signed-in', time: date, ids: [oldId, newId] });
  const [unsignedUrl, unsignedInit] = mock.mock.calls[1];
  expect(new URL(String(unsignedUrl)).searchParams.get('since')).toBe('2026-11-27T00:59:59.000Z');
  expect(new Headers(unsignedInit?.headers).has('Authorization')).toBe(false);
  const resumed = await new GitMeetingComments(source, 'again').readSince(meeting, mobile.checkpoint, signal);
  expect(resumed.checkpoint).toMatchObject({ mode: 'graphql', after: 'latest', ids: [oldId, newId] });
  const [signedUrl, signedInit] = mock.mock.calls[2];
  expect(signedUrl).toBe(graphql);
  expect(JSON.parse(String(signedInit?.body)).variables).toMatchObject({ after: 'signed-in', read: true, tail: false });
});

it('switches an anonymous-first reader to GraphQL without fetching history, including comments arriving during sign-in', async () => {
  const meeting = await emptyMeetingIdentity(meetingId);
  const older = bodyFor(await batch([first])), newer = bodyFor(await batch([second, reply]));
  const later = '2026-11-27T01:00:01.000Z';
  const tail = { nodes: [{ createdAt: later, fullDatabaseId: '2' }], pageInfo: { endCursor: 'anchor' } };
  const mock = network().mockResolvedValueOnce(json([restItem(1, older)]))
    .mockResolvedValueOnce(json({ data: { repository: { issue: { tail } } } }))
    .mockResolvedValueOnce(json([restItem(1, older), restItem(2, newer, later)]))
    .mockResolvedValueOnce(connection([], null));
  const old = await new GitMeetingComments(source, '').readSince(meeting, undefined, signal);
  const signed = new GitMeetingComments(source, 'token');
  const caughtUp = await signed.readSince(meeting, old.checkpoint, signal);
  expect(JSON.parse(String(mock.mock.calls[1][1]?.body)).variables).toMatchObject({ read: false, tail: true });
  expect(new URL(String(mock.mock.calls[2][0])).searchParams.get('since')).toBe('2026-11-27T00:59:59.000Z');
  expect(new Headers(mock.mock.calls[2][1]?.headers).get('Authorization')).toBe('Bearer token');
  expect(caughtUp.delta.entries).toEqual([second, reply]);
  expect(caughtUp.checkpoint).toMatchObject({ mode: 'graphql', after: 'anchor', time: later, ids: [2] });
  await signed.readSince(meeting, caughtUp.checkpoint, signal);
  expect(JSON.parse(String(mock.mock.calls[3][1]?.body)).variables).toMatchObject({ read: true, after: 'anchor' });
});

it('seeds the portable timestamp of an old signed-in checkpoint during an empty poll without downloading historical bodies', async () => {
  const meeting = await emptyMeetingIdentity(meetingId);
  const checkpoint = { mode: 'graphql', source: issueUrl, meetingId, after: 'old-graph-only' };
  const issueInfo = { comments: { nodes: [], pageInfo: { endCursor: null, hasNextPage: false } },
    tail: { nodes: [{ createdAt: date, fullDatabaseId: '99' }], pageInfo: { endCursor: 'old-graph-only' } } };
  const mock = network().mockResolvedValueOnce(json({ data: { repository: { issue: issueInfo } } }));
  const result = await new GitMeetingComments(source, 'token').readSince(meeting, checkpoint, signal);
  expect(result.delta.entries).toEqual([]);
  expect(result.checkpoint).toMatchObject({ ...checkpoint, time: date, ids: [99] });
  expect(JSON.parse(String(mock.mock.calls[0][1]?.body)).variables).toMatchObject({ read: true, after: 'old-graph-only', tail: true });
});

it('continues from the portable watermark if GitHub invalidates a cursor while signed out', async () => {
  const meeting = await emptyMeetingIdentity(meetingId);
  const checkpoint = { mode: 'rest', source: issueUrl, meetingId, after: 'expired', time: date, ids: [1] };
  const newer = bodyFor(await batch([second, reply]));
  const mock = network().mockResolvedValueOnce(json({ errors: [{ message: 'Invalid cursor' }] }))
    .mockResolvedValueOnce(json([restItem(2, newer)]));
  const read = await new GitMeetingComments(source, 'again').readSince(meeting, checkpoint, signal);
  expect(read.delta.entries).toEqual([second, reply]);
  expect(read.checkpoint).toMatchObject({ mode: 'rest', after: null, ids: [1, 2] });
  expect(new URL(String(mock.mock.calls[1][0])).searchParams.get('since')).toBe('2026-11-27T00:59:59.000Z');
});
