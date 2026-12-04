import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { getFeishuStatus } from '../api/client';
import FeishuDocumentChooser from '../components/FeishuDocumentChooser';

vi.mock('../api/client', () => ({ getFeishuStatus: vi.fn() }));
const status = vi.mocked(getFeishuStatus);
const dialog = () => screen.queryByRole('dialog', { name: '配置飞书会议存储' });

function Destination() {
  return <p>{useLocation().search}</p>;
}

function show(expanded = false) {
  return render(<MemoryRouter><Routes>
    <Route path="/" element={<FeishuDocumentChooser expanded={expanded} />} />
    <Route path="/feishu" element={<Destination />} />
  </Routes></MemoryRouter>);
}

afterEach(() => { cleanup(); vi.resetAllMocks(); sessionStorage.clear(); });

it('展开才检查，未配置时自动弹窗，关闭保留表链接，配置恢复后进入原表', async () => {
  status.mockResolvedValue({ enabled: false });
  show();
  expect(status).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('使用飞书云文档'));
  await screen.findByRole('dialog', { name: '配置飞书会议存储' });
  expect(screen.getByText('站点管理员设置')).toBeVisible();
  expect(screen.getByText('FEISHU_APP_SECRET')).not.toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '关闭' }));
  const input = screen.getByRole('textbox', { name: '飞书数据表或公论邀请链接' });
  const link = 'https://team.feishu.cn/base/Example?table=tblOne';
  fireEvent.change(input, { target: { value: link } });
  fireEvent.click(screen.getByRole('button', { name: '打开讨论' }));
  await screen.findByRole('dialog', { name: '配置飞书会议存储' });
  expect(input).toHaveValue(link);
  status.mockResolvedValue({ enabled: true });
  fireEvent.click(screen.getByRole('button', { name: '配置完成后重试' }));
  await screen.findByText(/base=Example&table=tblOne/);
  expect(dialog()).toBeNull();
});

it.each([true, false])('管理员可以复制权限清单，并在剪贴板不可用时手动复制（允许复制=%s）', async allowed => {
  status.mockResolvedValue({ enabled: false });
  const user = userEvent.setup();
  const writeText = vi.spyOn(navigator.clipboard, 'writeText');
  if (allowed) writeText.mockResolvedValue();
  else writeText.mockRejectedValue(new Error('clipboard denied'));
  show(true);
  await screen.findByRole('dialog', { name: '配置飞书会议存储' });
  await user.click(screen.getByText('站点管理员设置'));
  await user.click(screen.getByRole('button', { name: '复制权限清单' }));
  expect(writeText).toHaveBeenCalledOnce();
  const [payload] = writeText.mock.calls[0];
  expect(JSON.parse(payload)).toHaveProperty('scopes.tenant');
  if (allowed) {
    expect(await screen.findByText('已复制权限清单')).toBeVisible();
  } else {
    const fallback = await screen.findByRole('textbox', { name: '飞书权限清单' });
    expect(fallback).toHaveValue(payload);
    expect(fallback).toBeVisible();
  }
});

it('连接失败不误报未配置，关闭来源会中止尚未结束的检查', async () => {
  status.mockRejectedValueOnce(new Error('offline'));
  const first = show(true);
  await act(async () => { await Promise.resolve(); });
  expect(dialog()).toBeNull();
  first.unmount();
  let resolve!: (value: { enabled: boolean }) => void;
  status.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  show();
  const toggle = screen.getByText('使用飞书云文档');
  fireEvent.click(toggle);
  await waitFor(() => expect(status).toHaveBeenCalledTimes(2));
  const signal = status.mock.lastCall?.[0];
  fireEvent.click(toggle);
  await waitFor(() => expect(signal?.aborted).toBe(true));
  await act(async () => { resolve({ enabled: false }); });
  expect(dialog()).toBeNull();
});
