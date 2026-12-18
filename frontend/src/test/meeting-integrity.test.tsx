import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { emptyMeetingDelta, entryDigest, entryValue, meetingHash, verifiedGitPublication, type MeetingEntry } from '@gonglun/core';
import { gitMeetingPendingKey } from '../utils/gitMeetingRetry';
import MessageBody from '../components/MessageBody';
import MessageCard from '../components/MessageCard';
import GraphView from '../components/GraphView';
import {
  emptyMeetingIdentity,
  exportMeetingDelta,
  reconcileMeetingRecords,
  restoreMeetingDocument,
} from '../utils/meetingExchange';
import { signDeviceBatch, readDeviceBatch } from '../utils/meetingDevice';
import { meetingNotice } from '../utils/meetingNotice';
import { createLocalMessageFile } from '../utils/localMessageFile';
import type { DemoMessage } from '../utils/modelBridge';
import { LocalDiscussion } from '../utils/localDiscussion';

afterEach(cleanup);
const carrier = 'https://github.com/example/discussions/issues/1';
async function fixture() {
  const meeting = await emptyMeetingIdentity(crypto.randomUUID());
  const start = { ...createLocalMessageFile(), meeting, meetingIntegrity: 1 as const };
  const speech = (text: string) => ({
    type: 'text' as const,
    id: 'local:' + crypto.randomUUID(),
    text,
    at: '2026-12-01T08:00:00.000Z',
    speaker: '甲',
    speakerId: 'local:user:' + crypto.randomUUID(),
  });
  const first = speech('最初的文字'),
    second = speech('独立的正常发言');
  const edge: MeetingEntry = {
    id: 'local:' + crypto.randomUUID(),
    speakerId: first.speakerId,
    speaker: first.speaker,
    at: first.at,
    type: 'reply',
    source: second.id,
    targets: [first.id],
  };
  const base = emptyMeetingDelta({ meetingId: meeting.id, baseHash: meeting.baseHash });
  const wire = await signDeviceBatch({ ...base, entries: [first, second, edge] }, carrier);
  return { start, wire, base };
}
it('binds the title to the signed post and retry, without changing legacy digests or speaker IDs', async () => {
  const { wire, base } = await fixture();
  const original = wire.entries[0];
  if (original.type !== 'text') throw new Error('expected text');
  expect(await entryDigest(original)).toBe(await meetingHash(JSON.stringify([original.speaker, original.at, 'text', original.text])));
  const withTitle = { ...original, speakerTitle: '小林·公爵' };
  const batch = { ...base, entries: [withTitle] };
  expect(await gitMeetingPendingKey('local', batch)).not.toBe(await gitMeetingPendingKey('local', { ...base, entries: [original] }));
  const signed = await signDeviceBatch(batch, carrier);
  expect(signed.entries[0].speakerId).toBe(original.speakerId);
  expect((await readDeviceBatch(signed, base, carrier)).entries[0].speakerTitle).toBe('小林·公爵');
  signed.entries[0].speakerTitle = '子爵';
  const tampered = await readDeviceBatch(signed, base, carrier);
  expect(tampered.entries).toHaveLength(0);
  expect(tampered.modified?.[0]).not.toHaveProperty('speakerTitle');
  for (const speakerTitle of ['', '123456789', '甲\n乙', '\u202e伪装', '<img>', {}, null]) {
    expect(entryValue({ ...original, speakerTitle })).toBeUndefined();
  }
  const metered = await signDeviceBatch(batch, carrier, 88);
  expect((await readDeviceBatch(metered, base, carrier, 88)).entries).toHaveLength(1);
  expect(await verifiedGitPublication({delta: metered, fee: 1}, base, carrier, 88)).toBeUndefined();
});

it('shows a change at its authenticated ID, keeps its text out of the graph until expanded and out of outgoing speech', async () => {
  const { start, wire } = await fixture();
  const first = wire.entries[0];
  const original = (await readDeviceBatch(wire, wire, carrier)).entries;
  const old = reconcileMeetingRecords(start, { entries: original }).data;
  const edited = structuredClone(wire);
  Object.assign(edited.entries[0], { speaker: '手改署名', at: '损坏时间', text: '<b>手工替换</b>' });
  const checked = await readDeviceBatch(edited, wire, carrier);
  expect(checked.entries.map((e) => e.id)).toEqual(wire.entries.slice(1).map((e) => e.id));
  const { data } = reconcileMeetingRecords(old, checked, old);
  const row = data.messages.find((e) => e.id === first.id)!;
  expect(row.author).toBe('甲');
  expect(JSON.stringify(data)).not.toContain('最初的文字');
  expect(new Set((await exportMeetingDelta(await restoreMeetingDocument(data))).entries)).toEqual(
    new Set(wire.entries.slice(1)),
  );
  const message = { ...row, kind: 'normal' } as unknown as DemoMessage;
  const { container } = render(<MessageBody message={message}>旧正文</MessageBody>);
  expect(screen.queryByText('旧正文')).toBeNull();
  const summary = screen.getByText('发言已被修改 · 查看');
  expect(summary.closest('details')).not.toHaveAttribute('open');
  fireEvent.click(summary);
  expect(summary.closest('details')).toHaveAttribute('open');
  expect(screen.getByText('当前文字未经确认')).toBeVisible();
  expect(screen.getByText('<b>手工替换</b>')).toBeVisible();
  expect(container.querySelector('b')).toBeNull();
});
it('isolates unverifiable records, keeps the verified reply, then resolves the reference when the source returns', async () => {
  const { start, wire } = await fixture();
  const broken = structuredClone(wire);
  broken.receipts![0].signature = '00'.repeat(64);
  const checked = await readDeviceBatch(broken, wire, carrier);
  const { data } = reconcileMeetingRecords(start, checked);
  const target = wire.entries[0].id;
  expect(meetingNotice(data.messages.find((e) => e.id === target)!)).toEqual({ state: 'missing' });
  expect(data.relations).toHaveLength(1);
  expect(data.messages.map((e) => e.content)).toContain('独立的正常发言');
  const local = new LocalDiscussion(data, '乙');
  const text = await local.createMessage('root', { content: '再发一条' });
  await expect(
    local.createRelation('root', {
      relationType: 'REPLY',
      sourceMessageId: text.id,
      targetRefs: [{ kind: 'message', messageId: target }],
    }),
  ).rejects.toThrow('无法验证');
  const fresh = reconcileMeetingRecords(data, await readDeviceBatch(wire, wire, carrier), data).data;
  expect(fresh.messages.find((e) => e.id === target)?.content).toBe('最初的文字');
  for (const invalid of [
    { ...wire, receipts: [] },
    { ...wire, meetingId: crypto.randomUUID() },
  ])
    expect((await readDeviceBatch(invalid, wire, carrier)).entries).toEqual([]);
  expect((await readDeviceBatch(wire, wire, carrier + '2')).entries).toEqual([]);
});
it('discards altered reply endpoints and supports the next independent post', async () => {
  const { start, wire } = await fixture();
  const edited = structuredClone(wire);
  Object.assign(edited.entries[2], { source: 'local:' + crypto.randomUUID() });
  const { data } = reconcileMeetingRecords(start, await readDeviceBatch(edited, wire, carrier));
  expect(data.relations).toHaveLength(0);
  expect(data.messages.filter((e) => meetingNotice(e))).toHaveLength(1);
  const draft = new LocalDiscussion(data, '乙');
  await draft.createMessage('root', { content: '可以继续讨论' });
  await draft.commit(async (next) => {
    const outgoing = await exportMeetingDelta(next);
    expect(outgoing.entries.map((e) => e.type)).toEqual(['text', 'text', 'text']);
  });
});

it('opens GitHub edit history from both card views without selecting the message', () => {
  const url = carrier + '#issuecomment-123';
  const message = (link: string, edited = true, redacted = false): DemoMessage => ({
    id: 'message', author: '甲', kind: 'normal', content: '可核对的正文', createdAt: '2026-12-01T08:00:00Z',
    parts: [{ type: 'text', id: 'body', text: '可核对的正文' }, { type: 'data', id: 'local-origin',
      value: { format: 'gonglun-local-message', version: 1, gitComment: { url: link, edited, redacted } } }],
  });
  const select = vi.fn(), edited = message(url, true, true);
  const list = (row: DemoMessage) => <MessageCard msg={row} ctx={{}} onClick={select}/>;
  const ui = render(list(edited));
  const check = () => {
    const link = screen.getByRole('link', { name: '查看修改历史' });
    expect(link).toHaveAttribute('href', url);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noreferrer');
    expect(link.parentElement).toHaveTextContent('部分旧版不可用');
    fireEvent.click(link);
    expect(select).not.toHaveBeenCalled();
  };
  check();
  ui.rerender(list(message(url, false)));
  expect(screen.queryByRole('link', { name: '查看修改历史' })).toBeNull();
  ui.rerender(list(message('https://example.com/group/discussions/issues/1#issuecomment-2')));
  expect(screen.queryByRole('link', { name: '查看修改历史' })).toBeNull();
  ui.rerender(<GraphView messages={[edited]} edges={[]} draftUnits={[]} activeTextSelectId={null} lastClickedMessageId={null}
    onMessageClick={select} onMessageDoubleClick={vi.fn()} onTextMouseUp={vi.fn()} onEdgeLabelSingleClick={vi.fn()}
    onEdgeLabelDoubleClick={vi.fn()} onFragmentAnchorClick={vi.fn()} isFragmentSelected={() => false}/>);
  check();
});
