import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import type { PropsWithChildren } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ExportData } from '../api/client';
import { useGitMeetingSync } from '../hooks/useGitMeetingSync';
import { useWorkbenchData } from '../pages/workbench/useWorkbenchData';
import { forgetCloudMeetingArchives, getExportCacheReference, loadGitMeetingCheckpoint, loadReferencedExport, openFolderMeetingExport, saveGitMeetingCheckpoint } from '../utils/exportViewerCache';
import { gitMeetingBinding, clearGitMeetingTokens, setGitMeetingToken } from '../utils/gitMeetingSession';
import { GitMeetingComments, gitMeetingIssueUrl, type GitMeetingCommentCursor } from '../utils/gitMeetingComments';
import { GitRepositoryPoints } from '../utils/gitRepositoryPoints';
import type { GitMeetingDelta } from '../utils/gitMeetingTransport';
import { LocalDiscussion } from '../utils/localDiscussion';
import { createLocalMessageFile } from '../utils/localMessageFile';
import { createMeetingStart, exportMeetingDelta } from '../utils/meetingExchange';
import { gitCommentOrigin, meetingNotice } from '../utils/meetingNotice';
import { gitPointFixture } from './gitPointFixture';
import { githubSpeakerId, pointsMarker, publicationId } from '@gonglun/core';
import OfflineMeetingExchange from '../components/OfflineMeetingExchange';
import GitCommentHistory from '../components/GitCommentHistory';
import { getPreparedViewerExport } from '../utils/exportViewerSession';

const source = { repository: 'https://github.com/group/discussions', issue: 17 };
beforeEach(async () => {
  const { webcrypto } = await vi.importActual<{ webcrypto: Crypto }>('node:crypto');
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Unexpected HTTP request'); }));
  localStorage.clear(); sessionStorage.clear();
});
afterEach(() => {
  cleanup(); clearGitMeetingTokens();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});
async function speak(room: ExportData, content: string, replyTo?: string): Promise<ExportData> {
  const draft = new LocalDiscussion(room, { username: 'participant', id: await githubSpeakerId(37), createdAt: '' });
  const message = await draft.createMessage('root', { content });
  if (replyTo) await draft.createRelation('root', { relationType: 'REPLY', sourceMessageId: message.id,
    targetRefs: [{ kind: 'message', messageId: replyTo }] });
  let result!: ExportData;
  await draft.commit(async value => { result = value; });
  return result;
}

function renderGitWorkbench(room: ExportData) {
  const wrapper = ({ children }: PropsWithChildren) =>
    <MemoryRouter initialEntries={[{ pathname: '/viewer', state: { exportData: room } }]}>{children}</MemoryRouter>;
  return renderHook(() => {
    const view = useWorkbenchData({ user: null, authLoading: false, scopeMessageId: 'root', navigate: vi.fn(), viewMode: 'list' });
    const git = useGitMeetingSync(view.loadedExport ?? { ...room, meeting: undefined }, view.persistMeetingExport);
    return { view, git };
  }, { wrapper });
}

function issueStream(room: ExportData, pageSize = 100) {
  vi.spyOn(GitRepositoryPoints.prototype, 'policy').mockResolvedValue(null);
  vi.spyOn(GitMeetingComments.prototype, 'open').mockResolvedValue({ ...room.meeting!, title: '讨论', createdAt: room.exportedAt, path: '' });
  const records: GitMeetingDelta['entries'][] = [];
  const read = vi.spyOn(GitMeetingComments.prototype, 'readSince').mockImplementation(async (meeting, stored) => {
    const previous = stored as GitMeetingCommentCursor | undefined;
    const from = previous?.mode === 'graphql' ? Number(previous.after) : 0;
    const delta = { ...await exportMeetingDelta(room), entries: records.slice(from, from + pageSize).flat() };
    const checkpoint: GitMeetingCommentCursor = { mode: 'graphql', source: gitMeetingIssueUrl(source),
      meetingId: meeting.id, after: records.length ? String(Math.min(from + pageSize, records.length)) : null };
    return { delta, checkpoint, hasMore: from + pageSize < records.length };
  });
  const append = vi.spyOn(GitMeetingComments.prototype, 'append').mockImplementation(async delta => {
    records.push(delta.entries);
  });
  return { records, read, append };
}

it.each(['confirmed', 'lost'])('creates one Issue from the open discussion and enters it with a %s acknowledgement', async acknowledgement => {
  const room = await openFolderMeetingExport(await createMeetingStart(createLocalMessageFile()), source);
  const issues = 'https://api.github.com/repos/group/discussions/issues';
  const marker = '<!-- gonglun-git-discussion-v1 -->\n';
  const existing = { number: source.issue, title: room.scope.title, author_association: 'OWNER',
    body: marker + JSON.stringify({ meetingId: room.meeting!.id, title: room.scope.title, createdAt: room.exportedAt }) };
  const rows = [existing];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === 'https://api.github.com/user') return Response.json({ id: 37, login: 'participant' });
    if (url === 'https://api.github.com/graphql') return Response.json({
      data: { repository: { issue: { comments: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } } },
    });
    if (url.startsWith(issues + '/' + source.issue + '/comments?')) return Response.json([]);
    if (url.startsWith(issues + '?')) return Response.json(rows);
    const found = rows.find(row => url === issues + '/' + row.number);
    if (found) return Response.json(found);
    if (url === issues && init?.method === 'POST') {
      expect(new Headers(init.headers).get('Authorization')).toBe('Bearer test-token');
      const { title, body } = JSON.parse(String(init.body));
      expect(body).toContain('<!-- gonglun-git-discussion-v1 -->');
      const created = { number: 28, title, body, author_association: 'COLLABORATOR' };
      rows.push(created);
      if (acknowledgement === 'lost') throw new TypeError('connection closed after POST');
      return Response.json(created, { status: 201 });
    }
    throw new Error('Unexpected GitHub request');
  }));
  function Destination() {
    const data = getPreparedViewerExport(useLocation().state?.viewerInstanceKey);
    return <output>{data && gitMeetingBinding(data)?.source.issue} · {data?.scope.title}</output>;
  }
  render(<MemoryRouter><Routes>
    <Route path="/" element={<OfflineMeetingExchange data={room} onSave={vi.fn()} />} />
    <Route path="/viewer" element={<Destination />} />
  </Routes></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: '会议交换' }));
  fireEvent.click(screen.getByRole('button', { name: '查看仓库其他 Issues' }));
  fireEvent.click(await screen.findByRole('button', { name: '新建讨论 Issue' }));
  fireEvent.change(screen.getByLabelText('新 Issue 标题'), { target: { value: '下次周会' } });
  const create = screen.getByRole('button', { name: '创建并进入讨论' });
  expect(create).toBeDisabled();
  fireEvent.click(screen.getByText(/连接 GitHub 令牌以发言|使用个人访问令牌/, { selector: 'summary' }));
  fireEvent.change(screen.getByLabelText('GitHub 访问令牌'), { target: { value: 'test-token' } });
  fireEvent.click(screen.getByRole('button', { name: '连接令牌' }));
  await waitFor(() => expect(create).toBeEnabled());
  fireEvent.click(create);
  fireEvent.click(create);
  if (acknowledgement === 'lost') {
    expect(await screen.findByText(/尚未确认新建结果/)).toBeVisible();
    fireEvent.click(await screen.findByRole('button', { name: '#28 下次周会' }));
  }
  expect(await screen.findByText('28 · 下次周会')).toBeVisible();
  expect(rows.map(row => row.number)).toEqual([source.issue, 28]);
});

it('opens isolated Issues and persists only confirmed comments, including both records for a reply', async () => {
  const start = await createMeetingStart(createLocalMessageFile());
  const other = await openFolderMeetingExport(structuredClone(start), { ...source, issue: 18 });
  const room = await openFolderMeetingExport(start, source);
  const remote = issueStream(room);
  const cached = async (data = room) => await loadReferencedExport(getExportCacheReference(data)!) as ExportData;
  const { result } = renderGitWorkbench(room);
  await waitFor(() => expect(result.current.view.loadedExport?.meeting).toBeDefined());
  const outgoing = await speak(room, '第一次发言');
  const assigned = vi.fn();
  const send = () => result.current.view.persistMeetingExport(outgoing, room, true, { onAssignedIds: assigned });
  await act(async () => { await expect(send()).rejects.toThrow('令牌'); });
  expect(remote.append).not.toHaveBeenCalled();
  const account = { id: 37, login: 'participant', speakerId: await githubSpeakerId(37) };
  act(() => setGitMeetingToken(source.repository, 'test-credential', account));
  expect(result.current.view.viewerUser).toMatchObject({ id: account.speakerId, username: account.login });
  remote.append.mockRejectedValueOnce(new Error('接口拒绝'));
  await act(async () => { await expect(send()).rejects.toThrow('接口拒绝'); });
  expect((await cached()).messages).toHaveLength(0);
  await act(async () => { await send(); });
  const baseline = await cached();
  expect(baseline.messages.map(m => m.content)).toEqual(['第一次发言']);
  expect(assigned.mock.lastCall?.[0].get(outgoing.messages[0].id)).toBe(baseline.messages[0].id);
  expect(baseline.messages[0].id).not.toBe(outgoing.messages[0].id);
  const reply = await speak(baseline, '已收到', baseline.messages[0].id);
  await act(async () => { await result.current.view.persistMeetingExport(reply, baseline, true); });
  expect(remote.records.map(rows => rows.map(row => row.type))).toEqual([['text'], ['text', 'native']]);
  expect((await cached()).relations.some(r => r.id === remote.records[1][1].id)).toBe(true);
  expect((await cached(other)).messages).toHaveLength(0);
  expect(gitMeetingBinding(room)?.key).not.toEqual(gitMeetingBinding(other)?.key);
  expect(gitMeetingBinding(room)?.key).not.toContain('test-credential');
});

it('rechecks saved comments on reopen, resumes incremental reads and clears the cursor on logout', async () => {
  const room = await openFolderMeetingExport(await createMeetingStart(createLocalMessageFile()), source);
  const reference = getExportCacheReference(room)!;
  const remote = issueStream(room);
  setGitMeetingToken(source.repository, 'fixture');
  remote.records.push((await exportMeetingDelta(await speak(room, '先收到的发言'))).entries);
  const first = renderGitWorkbench(room);
  const cached = async () => await loadReferencedExport(reference) as ExportData;
  await waitFor(async () => expect(await loadGitMeetingCheckpoint(await cached())).toMatchObject({ after: '1' }));
  first.unmount();
  const saved = await cached();
  expect(await loadGitMeetingCheckpoint(room)).toBeUndefined();
  const restored = renderGitWorkbench(saved);
  await waitFor(() => expect(restored.result.current.git?.report?.message).toContain('已连接'));
  expect(remote.read.mock.lastCall?.[1]).toBeUndefined();
  remote.records.push((await exportMeetingDelta(await speak(room, '离线期间新增'))).entries);
  fireEvent(window, new Event('online'));
  await waitFor(async () => expect(await loadGitMeetingCheckpoint(await cached())).toMatchObject({ after: '2' }));
  expect(remote.read.mock.lastCall?.[1]).toMatchObject({ after: '1' });
  expect((await cached()).messages.map(m => m.content)).toEqual(['先收到的发言', '离线期间新增']);
  restored.unmount();
  const checkpoint = await loadGitMeetingCheckpoint(await cached()) as GitMeetingCommentCursor;
  await forgetCloudMeetingArchives();
  await saveGitMeetingCheckpoint(reference, checkpoint, new AbortController().signal);
  expect(await loadGitMeetingCheckpoint(saved)).toBeUndefined();
});

it('recovers a lost acknowledgement after background sync and accepts the next intentional send', async () => {
  const room = await openFolderMeetingExport(await createMeetingStart(createLocalMessageFile()), source);
  const remote = issueStream(room);
  const account = { id: 37, login: 'participant', speakerId: await githubSpeakerId(37) };
  setGitMeetingToken(source.repository, 'fixture', account);
  const { result } = renderGitWorkbench(room);
  await waitFor(() => expect(result.current.git?.report?.message).toContain('已连接'));
  remote.append.mockImplementationOnce(async delta => { remote.records.push(delta.entries); throw new Error('回执丢失'); });
  const send = async () => {
    const base = result.current.view.loadedExport!;
    await result.current.view.persistMeetingExport(await speak(base, '相同正文'), base, true);
  };
  await act(async () => { await expect(send()).rejects.toThrow('回执丢失'); });
  await waitFor(() => expect(result.current.view.loadedExport?.messages).toHaveLength(1));
  await act(async () => { await send(); });
  expect(remote.append).toHaveBeenCalledTimes(1);
  await act(async () => { await send(); });
  expect(remote.append).toHaveBeenCalledTimes(2);
  expect(new Set(result.current.view.loadedExport?.messages.map(m => m.id)).size).toBe(2);
});

it('applies each page before advancing the cursor to the next reply', async () => {
  const room = await openFolderMeetingExport(await createMeetingStart(createLocalMessageFile()), source);
  const remote = issueStream(room, 1);
  const message = await speak(room, '第一页');
  remote.records.push((await exportMeetingDelta(message)).entries);
  const reply = await speak(message, '第二页的回复', message.messages[0].id);
  remote.records.push((await exportMeetingDelta(reply)).entries.filter(row => row.id !== message.messages[0].id));
  setGitMeetingToken(source.repository, 'fixture');
  renderGitWorkbench(room);
  const reference = getExportCacheReference(room)!;
  await waitFor(async () => {
    const saved = await loadReferencedExport(reference) as ExportData;
    expect(await loadGitMeetingCheckpoint(saved)).toMatchObject({ after: '2' });
    expect(saved.messages).toHaveLength(3);
    expect(saved.relations).toHaveLength(1);
  });
  expect(remote.read.mock.calls[1][1]).toMatchObject({ after: '1' });
});

it('keeps the original comment link when an anonymous sync sees a previously verified post replaced with plain text', async () => {
  const room = await openFolderMeetingExport(await createMeetingStart(createLocalMessageFile()), source);
  vi.spyOn(GitRepositoryPoints.prototype, 'policy').mockResolvedValue(null);
  vi.spyOn(GitMeetingComments.prototype, 'open').mockResolvedValue({ ...room.meeting!, title: '讨论', createdAt: room.exportedAt, path: '' });
  const url = gitMeetingIssueUrl(source);
  const signed = await new GitMeetingComments(source, '', 37).prepare(await exportMeetingDelta(await speak(room, '原来的消息')));
  const id = signed.entries[0].id;
  const item = { id: 123, body: '<!-- gonglun-git-entries-v1 -->\n' + JSON.stringify(signed),
    created_at: '2026-12-01T08:00:00Z', updated_at: '2026-12-01T08:00:00Z',
    user: { id: 37, login: 'participant' }, author_association: 'MEMBER' };
  const api = 'https://api.github.com/repos/group/discussions/issues/17/comments';
  vi.stubGlobal('fetch', vi.fn((href: string) => {
    const address = new URL(href);
    expect(address.origin + address.pathname).toBe(api);
    if (address.searchParams.get('page') === '1' && !address.searchParams.has('since'))
      return Response.json([], { headers: { Link: '<' + api + '?page=2>; rel="next"' } });
    return Response.json([item]);
  }));
  const first = renderGitWorkbench(room);
  await waitFor(() => expect(first.result.current.view.loadedExport?.messages[0]?.content).toBe('原来的消息'));
  const reference = getExportCacheReference(room)!;
  const cached = async () => await loadReferencedExport(reference) as ExportData;
  expect(gitCommentOrigin((await cached()).messages[0])).toEqual({ url: url + '#issuecomment-123' });
  item.updated_at = '2026-12-01T08:01:00Z';
  item.body = '普通文字替换了整条签名评论';
  fireEvent(window, new Event('online'));
  await waitFor(() => expect(first.result.current.view.loadedExport?.messages[0]?.content).toBe('发言已被修改'));
  first.unmount();
  const reopened = renderGitWorkbench(await cached());
  await waitFor(() => expect(reopened.result.current.git?.report?.message).toContain('已连接'));
  const saved = await cached();
  expect(saved.messages).toHaveLength(1);
  expect(saved.messages[0].id).toBe(id);
  expect(meetingNotice(saved.messages[0])?.state).toBe('modified');
  expect(gitCommentOrigin(saved.messages[0])).toEqual({ url: url + '#issuecomment-123', edited: true });
  expect((await exportMeetingDelta(saved)).entries).toEqual([]);
  expect(JSON.stringify(saved)).not.toContain(item.body);
});

it('resumes an interrupted history scan in a room with over ten thousand comments', async () => {
  const room = await openFolderMeetingExport(await createMeetingStart(createLocalMessageFile()), source);
  const remote = issueStream(room);
  const speakerId = await githubSpeakerId(37);
  const count = 10_007;
  const ids = Array.from({ length: count }, (_, i) => {
    const id = 'local:' + crypto.randomUUID();
    remote.records.push([{ id, type: 'text', text: '发言 ' + i, speaker: 'participant', speakerId,
      at: new Date(Date.parse(room.exportedAt) + i).toISOString() }]);
    return id;
  });
  const read = remote.read.getMockImplementation()!;
  let interrupted = false;
  remote.read.mockImplementation((meeting, cursor, signal) => {
    if (!interrupted && (cursor as GitMeetingCommentCursor | undefined)?.after === '5200') {
      interrupted = true;
      return Promise.reject(new Error('读取中断'));
    }
    return read(meeting, cursor, signal);
  });
  const { result } = renderGitWorkbench(room);
  await waitFor(() => expect(result.current.git?.report?.message).toContain('从第 53 页继续'));
  expect(result.current.view.loadedExport?.messages).toHaveLength(100);
  act(() => result.current.git!.syncNow());
  await waitFor(() => expect(result.current.git?.report?.message).toContain('已连接'), { timeout: 10_000 });
  expect(result.current.view.loadedExport?.messages.map(row => row.id)).toEqual(ids);
  const positions = remote.read.mock.calls.map(call => (call[1] as GitMeetingCommentCursor | undefined)?.after);
  expect(positions.filter(cursor => cursor === undefined)).toHaveLength(1);
  expect(positions.filter(cursor => cursor === '5200')).toHaveLength(2);
  expect(positions).toHaveLength(Math.ceil(count / 100) + 1);
}, 15_000);

it('keeps pre-activation comments when the organizer clock was ahead of GitHub', async () => {
  const oldSource = { ...source, repository: source.repository + '-history' };
  const start = await openFolderMeetingExport(await createMeetingStart(createLocalMessageFile()), oldSource);
  const author = { id: 37, login: 'participant' };
  const github = gitPointFixture(oldSource.repository, 12, author);
  const activation = Date.parse(github.journal.created_at);
  const draft = await speak(start, '启用前的发言');
  const wire = await new GitMeetingComments(oldSource, 'fixture', author.id).prepare(await exportMeetingDelta(draft));
  const comment = github.comment(source.issue, '<!-- gonglun-git-entries-v1 -->\n' + JSON.stringify(wire), activation - 1000);
  const room = { meetingId: start.meeting!.id, title: '讨论', createdAt: new Date(activation + 60_000).toISOString() };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const reply = github.route(url, init);
    if (reply) return reply;
    const issueUrl = github.api + '/issues/' + source.issue;
    if (url === issueUrl) return Response.json({ number: source.issue, author_association: 'OWNER',
      created_at: new Date(activation - 60_000).toISOString(), body: '<!-- gonglun-git-discussion-v1 -->\n' + JSON.stringify(room) });
    if (url.startsWith(issueUrl + '/comments?')) return Response.json([comment]);
    throw new Error('Unexpected request: ' + url);
  }));
  const { result } = renderGitWorkbench(start);
  await waitFor(() => expect(result.current.view.loadedExport?.messages.map(row => row.content)).toEqual(['启用前的发言']));
});

it('recovers a lost send response, charges once and shows the witnessed original when the paid comment is edited', async () => {
  const start = await openFolderMeetingExport(await createMeetingStart(createLocalMessageFile()), source);
  const user = {id:37, login:'participant', speakerId:await githubSpeakerId(37)};
  setGitMeetingToken(source.repository,'fixture',user);
  const github = gitPointFixture(source.repository, 12, user);
  const begun = Date.now() - 3500;
  for (const offset of [0,1000,3000]) github.beat(begun + offset);
  const original: ReturnType<typeof github.comment>[] = [];
  vi.spyOn(GitMeetingComments.prototype,'open').mockResolvedValue({...start.meeting!,title:'讨论',createdAt:start.exportedAt,issueCreatedAt:start.exportedAt,path:''});
  const free = vi.spyOn(GitMeetingComments.prototype,'append');
  const published: GitMeetingDelta[] = [];
  vi.stubGlobal('fetch',vi.fn(async (url: string, init: RequestInit) => {
    const api = github.api;
    const read = github.route(url, init);
    if (read) return read;
    if (url === api+'/issues/17') return Response.json({number:17,author_association:'OWNER',body:'<!-- gonglun-git-discussion-v1 -->\n'+
      JSON.stringify({meetingId:start.meeting!.id,title:'讨论',createdAt:start.exportedAt})});
    if (url===api+'/issues/17/comments' && init.method==='POST') {
      const body=JSON.parse(String(init.body)).body;
      expect(body.startsWith(pointsMarker)).toBe(true);
      const request=JSON.parse(body.slice(pointsMarker.length));
      expect(request).toMatchObject({repositoryId:12,fee:1});
      published.push(request.delta);
      original.push(github.comment(17,body, Date.now()));
      if(published.length===1) throw new TypeError('Lost acknowledgement');
      return Response.json(original.at(-1), {status:201});
    }
    throw new Error('Unexpected request: '+url);
  }));
  const {result}=renderGitWorkbench(start);
  await waitFor(()=>expect(result.current.git?.points?.balance?.available).toBe(2));
  const onQueued=vi.fn();
  const send=async() => result.current.view.persistMeetingExport(await speak(start,'计费发言'),start,true,{onQueued});
  await act(async()=>{await expect(send()).rejects.toThrow();});
  await act(async()=>{await send();});
  expect(onQueued).toHaveBeenCalledOnce();
  expect(free).not.toHaveBeenCalled();
  expect(published[0]).toEqual(published[1]);
  expect(result.current.view.loadedExport?.messages).toHaveLength(0);
  await waitFor(()=>expect(result.current.git?.points?.pending).toBe(1));
  github.rows.push(...original);
  fireEvent(window,new Event('online'));
  await waitFor(()=>expect(result.current.git?.points).toMatchObject({pending:0,balance:{available:1},latest:{id:publicationId(published[0]),accepted:true}}));
  expect(result.current.view.loadedExport?.messages.map(row=>row.content)).toEqual(['计费发言']);
  expect((await result.current.git!.points!.client.history(user.id, 1, new AbortController().signal)).filter(row => row.kind === 'publish')).toHaveLength(1);
  const post = original[0];
  const originalBody = post.body;
  post.body = '在 GitHub 改写计费发言';
  post.updated_at = new Date(Date.parse(post.created_at) + 1000).toISOString();
  fireEvent(window, new Event('online'));
  const url = gitMeetingIssueUrl(source) + '#issuecomment-' + post.id;
  await waitFor(() => expect(result.current.git?.points?.recovered?.get(post.id)).toEqual({
    issue: source.issue, comment: post.id, kind: 'publish', edited: true,
  }));
  await waitFor(() => expect(gitCommentOrigin(result.current.view.loadedExport!.messages[0])).toEqual({
    url, edited: true, localProof: true,
  }));
  expect(result.current.view.loadedExport?.messages.map(row => row.content)).toEqual(['计费发言']);
  const client = result.current.git!.points!.client;
  expect(result.current.git?.points?.balance?.available).toBe(1);
  expect((await client.history(user.id, 1, new AbortController().signal)).filter(row => row.kind === 'publish')).toHaveLength(1);
  const badge = render(<GitCommentHistory message={result.current.view.loadedExport!.messages[0]} />);
  expect(badge.getByText(/原发言已从本机凭据恢复/)).toBeVisible();
  expect(badge.getByRole('link', { name: '查看修改历史' })).toHaveAttribute('href', url);
  post.body = originalBody;
  post.updated_at = post.created_at;
  act(() => result.current.git!.syncNow());
  await waitFor(() => {
    expect(result.current.git?.points?.recovered?.size).toBe(0);
    expect(gitCommentOrigin(result.current.view.loadedExport!.messages[0])?.localProof).toBeUndefined();
  });
  expect(result.current.view.loadedExport?.messages.map(row => row.content)).toEqual(['计费发言']);
});
