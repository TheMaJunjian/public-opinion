import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import MaskedHomeSummary from '../pages/workbench/ui/MaskedHomeSummary';

it('opens one of several reviews at its exact revision without unfolding all the messages', () => {
  const toggle = vi.fn(), open = vi.fn();
  render(<MaskedHomeSummary group={{ rows: [], count: 32, direct: 1, sources: [
    { messageId: 'same-source', revision: 1, count: 30 },
    { messageId: 'same-source', revision: 2, count: 2 },
  ] }} expanded={false} toggle={toggle} open={open} />);
  expect(screen.getByText(/已收起 32 条消息/)).toHaveTextContent('1 条审核未通过，31 条因来源被遮挡');
  const trigger = screen.getByRole('button', { name: '查看 2 项审核' });
  fireEvent.click(trigger);
  const list = within(screen.getByRole('list', { name: '按审核版本查看' }));
  fireEvent.click(list.getByRole('button', { name: /第 2 版.*涉及 2 条消息/ }));
  expect(open).toHaveBeenCalledWith('same-source', 2);
  expect(toggle).not.toHaveBeenCalled();
  fireEvent.keyDown(list.getByRole('button', { name: /涉及 30 条消息/ }), { key: 'Escape' });
  expect(trigger).toHaveFocus();
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('list')).toBeNull();
});
