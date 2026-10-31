import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import MessageCard from '../components/MessageCard';
import GraphView, { type GraphViewProps } from '../components/GraphView';
import OrganizationFrameHeader from '../components/graph/OrganizationFrameHeader';
import { setTheme, type Theme } from '../theme/theme';
import { PART_SELECTION_EVENT } from '../utils/messageElementSelection';
import type { DemoEdge, DemoMessage } from '../utils/modelBridge';

const message: DemoMessage = {
  id: 'm', revision: 2, kind: 'normal', author: '甲', createdAt: '2026-01-01', content: '延长图书馆开放时间',
  parts: [{ id: 'body', type: 'text', text: '延长图书馆开放时间' }],
};
afterEach(() => {
  cleanup(); localStorage.clear();
  delete document.documentElement.dataset.appearance; delete document.documentElement.dataset.theme;
});
describe('arena type inscriptions', () => {
  it.each([0, 36, 280, 1600])('keeps real card, edge, frame and decoration interactions at investment %s', total => {
    setTheme('gpt-arena');
    const geometry = vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 20, 28, 14));
    const level = String([0, 36, 280, 1600].indexOf(total));
    const relation = (id: string, type: DemoEdge['relationType'], from: string, to: string): DemoEdge => ({
      id, relationMessageId: id, relationType: type, relationLabel: type,
      from: { messageId: from, selection: { kind: 'whole' } }, to: { messageId: to, selection: { kind: 'whole' } },
    });
    const relations: DemoMessage[] = (['classify', 'reference', 'agree', 'tag'] as const).map(type => ({
      ...message, id: type, kind: 'relation', relationType: type, relationPayload: type === 'tag' ? { label: '需要数据' } : undefined,
    }));
    const messages = [message, { ...message, id: 'peer' }, ...relations];
    const selectEdge = vi.fn(), quickVote = vi.fn(), selectVote = vi.fn(), selectTag = vi.fn(), selectFrame = vi.fn();
    const view = render(<GraphView messages={messages}
      edges={[relation('classify', 'classify', 'anon:classify', 'm'), relation('reference', 'reference', 'm', 'peer'), relation('agree', 'agree', 'anon:agree', 'm'), relation('tag', 'tag', 'anon:tag', 'm')]}
      draftUnits={[]} activeTextSelectId={null} lastClickedMessageId={null}
      traceFrameIds={new Set(['classify'])} traceExpandedFrameIds={new Set(['classify'])}
      decorationExpansion={{requestId: 1, messageIds: ['m']}}
      stakeCounts={Object.fromEntries(messages.map(item => [item.id, { truth: { pro: total, con: 0 }, value: { pro: 0, con: 0 } }]))}
      onMessageClick={selectFrame} onMessageDoubleClick={vi.fn()} onTextMouseUp={vi.fn()}
      onEdgeLabelSingleClick={selectEdge} onEdgeLabelDoubleClick={vi.fn()} onFragmentAnchorClick={vi.fn()} isFragmentSelected={() => false}
      onDecorationIconClick={quickVote} onDecorationBodyClick={selectVote} onTagBodyClick={selectTag} />);
    try {
      for (const selector of ['.themed-message[data-msgid="m"]', '.graph-edge-label', '[data-frame-visual="classify"]', '[data-skin-frame-header]', '[data-skin-decoration="agree"]', '[data-skin-tag]']) {
        expect(view.container.querySelector(selector)).toHaveAttribute('data-stake-level', level);
      }
      for (const selector of ['.skin-edge-art', '.skin-edge-label-art', '.skin-frame-art']) {
        expect(view.container.querySelector(selector)).toHaveAttribute('pointer-events', 'none');
      }
      fireEvent.click(view.container.querySelector('[data-directed-edge-label="reference"]')!);
      expect(selectEdge).toHaveBeenCalledWith(expect.anything(), 'reference', 'reference');
      const vote = view.container.querySelector('[data-skin-decoration="agree"]')!;
      fireEvent.click(vote.children[0]);
      expect(quickVote).toHaveBeenCalledWith('m', 'agree');
      expect(selectVote).not.toHaveBeenCalled();
      fireEvent.click(vote.children[1]);
      expect(selectVote).toHaveBeenCalledWith(expect.anything(), 'm', 'agree');
      fireEvent.click(view.container.querySelector('[data-skin-tag]')!);
      expect(selectTag).toHaveBeenCalledOnce();
      fireEvent.click(view.container.querySelector('[data-skin-frame-header] .arena-type-inscription')!);
      expect(selectFrame).toHaveBeenCalledWith(expect.anything(), 'classify');
    } finally { view.unmount(); geometry.mockRestore(); }
  });

  it.each(['normal', 'classify', 'summary', 'governance'] as const)('%s type selects the entire list card, never a hidden part', kind => {
    setTheme('gpt-arena');
    const select = vi.fn(), partSelect = vi.fn();
    const msg = { ...message, kind: kind === 'classify' || kind === 'summary' ? 'relation' as const : kind, relationType: kind === 'classify' || kind === 'summary' ? kind : undefined };
    window.addEventListener(PART_SELECTION_EVENT, partSelect);
    try {
      const view = render(<MessageCard msg={msg} ctx={{}} onClick={select} />);
      const inscription = view.container.querySelector('.arena-type-inscription')!;
      expect(inscription).not.toHaveAttribute('role');
      expect(inscription).not.toHaveAttribute('tabindex');
      expect(inscription).not.toHaveAttribute('data-message-reference');
      fireEvent.click(inscription);
      expect(select).toHaveBeenCalledOnce();
      expect(partSelect).not.toHaveBeenCalled();
    } finally { window.removeEventListener(PART_SELECTION_EVENT, partSelect); }
  });

  it.each(['normal', 'classify'] as const)('%s graph card retains selection and navigation through its inscription', kind => {
    setTheme('gpt-arena');
    const select = vi.fn(), navigate = vi.fn();
    const props: GraphViewProps = {
      messages: [{ ...message, ...(kind === 'classify' ? { kind: 'relation', relationType: 'classify' } as const : {}) }],
      edges: [], draftUnits: [], activeTextSelectId: null, lastClickedMessageId: null,
      onMessageClick: select, onMessageDoubleClick: navigate, onTextMouseUp: vi.fn(),
      onEdgeLabelSingleClick: vi.fn(), onEdgeLabelDoubleClick: vi.fn(), onFragmentAnchorClick: vi.fn(), isFragmentSelected: () => false,
    };
    const view = render(<GraphView {...props} />);
    const inscription = view.container.querySelector('.arena-type-inscription')!;
    fireEvent.click(inscription);
    fireEvent.doubleClick(inscription);
    expect(select).toHaveBeenCalledWith(expect.anything(), 'm');
    expect(navigate).toHaveBeenCalledWith(expect.anything(), 'm');
  });

  it.each(['classify', 'summary', 'merge', 'arrange'] as const)('%s frame keeps its title and member selector with a static inscription', kind => {
    setTheme('gpt-arena');
    const navigate = vi.fn();
    const msg: DemoMessage = { ...message, kind: 'relation', relationType: kind, parts: [...message.parts!, { id: 'group', type: 'relation', relation: kind, roles: { members: [{ id: 'member', reference: { messageId: 'a' } }] } }] };
    const view = render(<div onDoubleClick={navigate}><OrganizationFrameHeader message={msg} messageId="m" kind={kind} memberCount={1} selectedUnits={[]} activeText={false} /></div>);
    fireEvent.doubleClick(view.container.querySelector('.arena-type-inscription')!);
    expect(navigate).toHaveBeenCalledOnce();
    if (kind !== 'summary') expect(view.getByRole('button', { name: '选择所含消息' })).toBeInTheDocument();
    expect(view.container.querySelector('.skin-frame-title [data-message-part-id="body"]')).toBeInTheDocument();
    const body = view.container.querySelector('[data-message-part-id="body"]');
    act(() => setTheme('opus-paper'));
    expect(view.container.querySelector('[data-message-part-id="body"]')).toBe(body);
    act(() => setTheme('gpt-arena'));
    expect(view.container.querySelector('[data-message-part-id="body"]')).toBe(body);
  });

  it.each(['gpt', 'opus-paper'] as Theme[])('preserves %s part selection and keeps the text node mounted across theme changes', theme => {
    setTheme(theme);
    const receive = vi.fn(), select = vi.fn();
    window.addEventListener(PART_SELECTION_EVENT, receive);
    try {
      const view = render(<MessageCard msg={message} ctx={{}} onClick={select} />);
      const text = view.container.querySelector('[data-message-part-id="body"]')!;
      fireEvent.click(view.getByRole('button', { name: '选择文本' }));
      expect(receive).toHaveBeenCalledOnce();
      expect(select).not.toHaveBeenCalled();
      act(() => setTheme('gpt-arena'));
      expect(view.queryByRole('button', { name: '选择文本' })).toBeNull();
      expect(view.container.querySelector('[data-message-part-id="body"]')).toBe(text);
      act(() => setTheme(theme));
      expect(view.getByRole('button', { name: '选择文本' })).toBeInTheDocument();
      expect(view.container.querySelector('[data-message-part-id="body"]')).toBe(text);
    } finally { window.removeEventListener(PART_SELECTION_EVENT, receive); }
  });
});
