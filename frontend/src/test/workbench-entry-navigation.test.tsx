import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BrowserRouter, HashRouter, Link, Route, useNavigate } from 'react-router-dom';
import type { WorkbenchSnapshot } from '@gonglun/core';
import RetainedAppRoutes from '../components/RetainedAppRoutes';
import { useWorkbenchData } from '../pages/workbench/useWorkbenchData';

const mocks = vi.hoisted(() => ({ load: vi.fn(), close: vi.fn(), user: { id: 'u', username: '读者', createdAt: '' } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('../api', () => ({ api: { getDiscussionSnapshot: mocks.load, subscribeChanges: () => ({ close: mocks.close }) } }));

function Workbench() {
  const navigate = useNavigate();
  const { discussionPage, messages } = useWorkbenchData({
    user: mocks.user, authLoading: false, scopeMessageId: 'root', navigate, viewMode: 'graph',
  });
  return <>
    {discussionPage && <p>{discussionPage.focusId} · {messages.length} 条消息</p>}
    <input aria-label="草稿" />
    <button onClick={() => navigate('/messages', { replace: true })}>清理定位参数</button>
    <button onClick={() => navigate(-1)}>返回</button>
  </>;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  mocks.load.mockImplementation(async ({ focusId }): Promise<WorkbenchSnapshot> => ({
    regionId: 'room', sequence: 1, scope: { messageId: null, title: '讨论' },
    // The reply's window already contains the parent, but none of its other replies.
    messages: (focusId === 'parent' ? ['parent', 'reply', 'sibling'] : ['parent', 'reply']).map(id => ({
      id, revision: 1, parts: [{ id: 'body', type: 'text', text: id }], kind: 'TEXT', contentType: 'TEXT',
      content: id, createdAt: '', createdBy: mocks.user,
    })),
    relations: [], users: [mocks.user], stakes: {}, tagCounts: {}, attentionUsers: {},
    discussion: { focusId, pageIds: [], nextCursor: null, memberCounts: {} },
  }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it.each([false, true])('opens a new scope when a known ancestor is entered from home (hash=%s)', async hash => {
  window.history.replaceState({ key: 'home', idx: 0 }, '', hash ? '/#/' : '/');
  const Router = hash ? HashRouter : BrowserRouter;
  render(<Router><RetainedAppRoutes>
    <Route path="/" element={<><Link to="/messages?msg=reply">回复</Link><Link to="/messages?msg=parent">原帖</Link></>} />
    <Route path="/messages" element={<Workbench />} />
  </RetainedAppRoutes></Router>);
  fireEvent.click(screen.getByText('回复'));
  await screen.findByText('reply · 2 条消息');
  fireEvent.change(screen.getByLabelText('草稿'), { target: { value: '先写一半' } });
  fireEvent.click(screen.getByText('清理定位参数'));
  expect(screen.getByLabelText('草稿')).toHaveValue('先写一半');
  expect(mocks.load).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText('返回'));
  fireEvent.click(await screen.findByText('原帖'));
  await screen.findByText('parent · 3 条消息');
  expect(mocks.load).toHaveBeenCalledTimes(2);
  expect(mocks.close).toHaveBeenCalledOnce();
});
