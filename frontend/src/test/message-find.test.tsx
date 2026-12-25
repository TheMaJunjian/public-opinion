import { useRef, useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import MessageFind, { type FindNavigation } from '../pages/workbench/ui/MessageFind';
import { findMessages, indexDiscussion, resultExcerpt, highlightMessage, clearFindHighlight } from '../utils/messageFind';
import type { DemoMessage } from '../utils/modelBridge';
import { publicPostPartId } from '../utils/publicPostSource';

const post = (id: string, content: string, extra: Partial<DemoMessage> = {}): DemoMessage => ({
  id, content, author: 'Alex', kind: 'normal', createdAt: '', ...extra,
});
const list: DemoMessage[] = [
  post('gh:ic4', 'first', {sequence: 37, parts: [
    { type: 'text', id: 'body', text: 'Quoted words:\n  what if the API returned an error?' },
    { type: 'code', id: 'snippet', language: 'ts', source: 'let result = do_it(a[0]);' },
    { type: 'data', id: publicPostPartId, value: { author: 'User.A', source: 'https://github.com/a/b/issues/9',
      position: 3, url: 'https://github.com/A/b/issues/9#issuecomment-4', anchor: 'issuecomment-4' } },
    { type: 'data', id: 'meta', value: { privateField: 'unsearchable' } },
  ] }),
  post('other', 'This error occurs after we open issue #3 twice.'),
  post('restricted', 'unsearchable', { restricted: true }),
  post('preview', 'unsearchable', { readerPreview: true }),
  post('automatic', 'unsearchable', { kind: 'join' }),
];
afterEach(() => { vi.unstubAllGlobals(); });
it('matches literal quotes, code, authors and original positions without exposing restricted rows or metadata', () => {
  const index = indexDiscussion(list);
  expect(index).toHaveLength(2);
  for (const q of ['words: what', 'do_it(a[0]);', '@user.a', '#003', 'gh:ic4']) {
    expect(findMessages(index, q).map(item => item.entry.id)).toEqual(['gh:ic4']);
  }
  expect(findMessages(index, '  ')).toEqual([]);
  // The letters in 'twice' are a real hit. The prefix of gh:ic4 is not.
  expect(findMessages(index, 'ic').map(hit => hit.entry.id)).toEqual(['other']);
  expect(findMessages(index, 'gh:')).toEqual([]);
  expect(findMessages(index, '4')).toEqual([]);
  expect(findMessages(index, 'unsearchable')).toEqual([]);
  expect(findMessages(index, '.*')).toEqual([]);
  expect(findMessages(index, 'error')).toHaveLength(2);
  const long = indexDiscussion([post('long', '前言'.repeat(1800) + '相同的观点' + '尾声'.repeat(1800))]);
  const excerpt = resultExcerpt(findMessages(long, '相同的观点')[0], '相同的观点');
  expect(excerpt.before.startsWith('…')).toBe(true);
  expect(excerpt.match).toBe('相同的观点');
  expect(excerpt.after.endsWith('…')).toBe(true);
  expect(excerpt.before.length + excerpt.after.length).toBeLessThan(110);
});

function View({ navigate, view = 'graph' }: { navigate: FindNavigation; view?: 'graph' | 'list' }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  return <div><button ref={trigger} onClick={() => setOpen(true)}>Find</button><textarea aria-label="draft" />
    <MessageFind messages={list} navigate={navigate} trigger={trigger} panel={panel} view={view} open={open} setOpen={setOpen}/>
    <div ref={panel} />
  </div>;
}
it('finds non-mounted messages, wraps in both directions and retains the located item on switching views', () => {
  const navigate = vi.fn<FindNavigation>();
  const page = render(<View navigate={navigate}/>);
  const shortcut = { ctrlKey: true, key: 'f' };
  fireEvent.keyDown(screen.getByRole('textbox'), shortcut);
  expect(screen.queryByRole('searchbox')).toBeNull();
  fireEvent.keyDown(window, shortcut);
  const search = screen.getByRole('searchbox');
  expect(search).toHaveFocus();
  fireEvent.change(search, { target: { value: 'error' } });
  expect(screen.getByRole('status')).toHaveTextContent('找到 2 条消息');
  expect(screen.getAllByText('error', { selector: 'mark' })).toHaveLength(2);
  fireEvent.keyDown(search, { key:'Enter', isComposing: true });
  expect(navigate).not.toHaveBeenCalled();
  fireEvent.keyDown(search, { key: 'Enter', shiftKey: true });
  expect(navigate.mock.calls[0][0]).toBe('other');
  fireEvent.keyDown(search, { key: 'Enter' });
  expect(navigate.mock.calls[1][0]).toBe('gh:ic4');
  act(() => navigate.mock.calls[0][1](false));
  expect(screen.getByRole('status')).toHaveTextContent('第 1 条，共 2 条');
  page.rerender(<View navigate={navigate} view="list"/>);
  expect(navigate.mock.calls[2][0]).toBe('gh:ic4');
  fireEvent.click(screen.getByRole('button',{name:'结果列表'}));
  fireEvent.click(screen.getAllByText('error', { selector: 'mark' })[1]);
  expect(navigate.mock.calls[3][0]).toBe('other');
  fireEvent.keyDown(search, {key:'Escape'});
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(screen.getByRole('button', {name:'Find'})).toHaveFocus();
});

it('highlights across annotation spans without rewriting text or the browser selection', () => {
  const highlights = new Map<string, Set<Range>>();
  vi.stubGlobal('CSS', { escape:(id: string)=>id, highlights });
  vi.stubGlobal('Highlight', class extends Set<Range> { constructor(...ranges: Range[]) {super(ranges);} });
  const host = document.createElement('section');
  host.innerHTML = '<div data-msgid="a" class="themed-message"><div class="message-card-body">💬 foo <span>ba</span>r <b>BA</b>R</div></div>';
  const before = host.innerHTML;
  highlightMessage(host, 'a', 'bar');
  expect([...(highlights.get('gonglun-message-find') ?? [])].map(r => r.toString())).toEqual(['bar','BAR']);
  highlightMessage(host, 'a', '💬 FOO BAR');
  expect([...(highlights.get('gonglun-message-find') ?? [])][0].toString()).toBe('💬 foo bar');
  expect(host.innerHTML).toBe(before);
  clearFindHighlight();
  expect(highlights.size).toBe(0);
});
