import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { PARTICIPATION_AGREEMENT_VERSION } from '@gonglun/core';
import LoginPage from '../pages/LoginPage';

const {status, loginWithDouyin, start} = vi.hoisted(() => ({status:vi.fn(), loginWithDouyin:vi.fn(), start:vi.fn()}));
vi.mock('../api/client', async original => ({
  ...await original<typeof import('../api/client')>(), getDouyinStatus:status, startDouyinLogin:start,
}));
vi.mock('../context/AuthContext', () => ({useAuth: () => ({login:vi.fn(), loginWithDouyin})}));
beforeEach(() => vi.resetAllMocks());
function renderPage(path: string) {
  return render(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/login" element={<LoginPage />} />
    <Route path="/feishu" element={<p>原飞书讨论</p>} />
  </Routes></MemoryRouter>);
}

it('confirms a first-time participant, binds the device and returns to the original discussion', async () => {
  status.mockResolvedValue({enabled:true,pending:{name:null,needsAgreement:true,returnTo:'/feishu?base=baseA&table=tblA'}});
  renderPage('/login?douyin=confirmed');
  fireEvent.change(await screen.findByLabelText('选择你在讨论中使用的与会者名'), {target:{value:'讨论者A'}});
  expect(screen.getByRole('button', {name:'进入讨论'})).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', {name:'进入讨论'}));
  expect(await screen.findByText('原飞书讨论')).toBeVisible();
  expect(loginWithDouyin).toHaveBeenCalledWith('讨论者A',PARTICIPATION_AGREEMENT_VERSION);
});
it('returns an existing participant without requesting another name or agreement', async () => {
  status.mockResolvedValue({enabled:true,pending:{name:'现有与会者',needsAgreement:false,returnTo:'/feishu?base=baseA&table=tblA'}});
  renderPage('/login?douyin=confirmed');
  expect(await screen.findByText('已识别与会者「现有与会者」')).toBeVisible();
  expect(screen.queryByRole('checkbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', {name:'进入讨论'}));
  expect(await screen.findByText('原飞书讨论')).toBeVisible();
});
it('keeps the destination on retry after cancellation and only offers enabled providers', async () => {
  status.mockResolvedValue({enabled:true});
  start.mockRejectedValue(new Error('授权暂时不可用'));
  renderPage('/login?douyin=cancelled&returnTo=%2Ffeishu%3Fbase%3DbaseA%26table%3DtblA');
  expect(screen.getByRole('alert')).toHaveTextContent('取消');
  fireEvent.click(screen.getByRole('button', {name:'返回登录'}));
  const button = await screen.findByRole('button', {name:'使用抖音账号登录'});
  await act(async () => { fireEvent.click(button); });
  expect(start).toHaveBeenCalledWith('/feishu?base=baseA&table=tblA',false);
  expect(screen.getByRole('alert')).toHaveTextContent('授权暂时不可用');
});
