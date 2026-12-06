import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import MailMeetingPage from '../pages/MailMeetingPage';
import MailInboxPage from '../pages/MailInboxPage';
import { mailDeliveryMessage } from '../hooks/useMailMeetingSync';
import { MailComposerInvite } from '../components/MailMeetingExchange';
import MailViewerAccess from '../components/MailViewerAccess';
import { mailRequest, readMailAccess } from '../utils/mailMeeting';

vi.mock('../utils/mailMeeting', async (original) => ({
  ...(await original<typeof import('../utils/mailMeeting')>()),
  mailRequest: vi.fn(),
  readMailAccess: vi.fn(),
}));
const id = 'b88ddcfe-771a-47b4-bc9e-55356656a155';
const identity = {
  meetingId: id,
  title: '会议',
  baseHash: 'a'.repeat(64),
  speaker: '甲',
  speakerId: 'local:user:' + id,
  owner: true,
};
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('shows the history grant and verifies the invited email before offering admission', async () => {
  vi.mocked(readMailAccess)
    .mockResolvedValueOnce({ state: 'verify' })
    .mockResolvedValueOnce({ state: 'invited', title: '讨论', email: 'guest@example.test' });
  vi.mocked(mailRequest).mockResolvedValue({});
  render(
    <MemoryRouter initialEntries={['/mail/' + id]}>
      <Routes>
        <Route path="/mail/:id" element={<MailMeetingPage />} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.change(await screen.findByLabelText('受邀邮箱'), { target: { value: 'guest@example.test' } });
  fireEvent.click(screen.getByRole('button', { name: '获取验证码' }));
  fireEvent.change(await screen.findByLabelText('邮箱验证码'), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: '验证邮箱' }));
  expect(await screen.findByRole('button', { name: '加入讨论' })).toBeVisible();
  expect(screen.getByText('加入后可查看本场讨论的全部历史发言。')).toBeVisible();
  expect(mailRequest).toHaveBeenCalledWith(
    '/' + id + '/verify',
    { email: 'guest@example.test', code: '123456' },
    expect.any(AbortSignal),
  );
});
it('hides a cached archive until the same member is verified', async () => {
  vi.mocked(readMailAccess).mockResolvedValue({ state: 'verify' });
  render(
    <MemoryRouter
      initialEntries={[
        {
          pathname: '/viewer',
          state: { viewerCacheRef: { archiveId: 'mail-meeting:' + id + ':' + identity.speakerId } },
        },
      ]}
    >
      <Routes>
        <Route
          path="/viewer"
          element={
            <MailViewerAccess>
              <p>私有历史</p>
            </MailViewerAccess>
          }
        />
        <Route path="/mail/:id" element={<p>请验证受邀邮箱</p>} />
      </Routes>
    </MemoryRouter>,
  );
  expect(screen.queryByText('私有历史')).toBeNull();
  expect(await screen.findByText('请验证受邀邮箱')).toBeVisible();
  expect(screen.queryByText('私有历史')).toBeNull();
});
it('discovers invitations in this installation and keeps the join visibly pending until archive confirmation', async () => {
  const invitation = { id, title: '异地讨论', owner: 'owner@qq.com', state: 'invited' };
  vi.mocked(mailRequest).mockImplementation(async (path) => {
    if (path === '/account') return { enabled: true, connected: true, email: 'guest@163.com', domains: [] };
    if (path === '/inbox/refresh' || path === '/inbox') return [invitation];
    return {
      state: 'waiting',
      title: invitation.title,
      status: { queued: 0, sent: 0, syncPending: true, lastSync: 0 },
    };
  });
  vi.mocked(readMailAccess).mockResolvedValue({
    state: 'invited',
    viaEmail: true,
    email: 'guest@163.com',
    title: invitation.title,
  });
  render(
    <MemoryRouter initialEntries={['/mail/inbox']}>
      <Routes>
        <Route path="/mail/inbox" element={<MailInboxPage />} />
        <Route path="/mail/:id" element={<MailMeetingPage />} />
      </Routes>
    </MemoryRouter>,
  );
  const link = await screen.findByRole('link', { name: '异地讨论' });
  expect(link).toHaveAttribute('href', '/mail/' + id);
  fireEvent.click(link);
  fireEvent.change(await screen.findByLabelText('显示名'), { target: { value: '新成员' } });
  fireEvent.click(screen.getByRole('button', { name: '加入讨论' }));
  expect(await screen.findByRole('status')).toHaveTextContent('等待归档端确认');
  expect(mailRequest).toHaveBeenCalledWith('/' + id + '/join', { name: '新成员' }, expect.any(AbortSignal));
});
it('describes the observable mail delivery state while the archive is unavailable', () => {
  const state = { queued: 0, sent: 0, lastSync: 0, syncPending: false };
  expect(mailDeliveryMessage({ ...state, queued: 1 })).toContain('待发送');
  expect(mailDeliveryMessage({ ...state, sent: 1 })).toContain('等待归档端确认');
  expect(mailDeliveryMessage({ ...state, syncPending: true })).toContain('等待归档端回复');
  expect(mailDeliveryMessage({ ...state, lastSync: Date.now() })).toContain('上次收到归档回信');
});
it('archives a Unicode post once and retries just the invitation after SMTP failure', async () => {
  const publish = vi.fn(async () => 'local:' + id);
  vi.mocked(mailRequest).mockRejectedValueOnce(new Error('发送失败')).mockResolvedValueOnce({ count: 2 });
  render(<MailComposerInvite identity={identity} enabled publish={publish} />);
  fireEvent.click(screen.getByRole('button', { name: '发表并邀请' }));
  fireEvent.change(screen.getByLabelText('受邀邮箱'), {
    target: { value: 'a@example.test，b@example.test' },
  });
  fireEvent.click(screen.getByRole('button', { name: '确认发表并邀请' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('发言已归档');
  fireEvent.click(screen.getByRole('button', { name: '重试邀请' }));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('2 位成员'));
  expect(publish).toHaveBeenCalledTimes(1);
  expect(mailRequest).toHaveBeenCalledTimes(2);
  expect(vi.mocked(mailRequest).mock.calls[1]).toEqual(vi.mocked(mailRequest).mock.calls[0]);
});
