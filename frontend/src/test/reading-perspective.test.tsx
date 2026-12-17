import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import type { Participant } from '@gonglun/core';
import type { Message, Relation } from '../types';
import { useWorkbenchPerspective } from '../pages/workbench/useWorkbenchPerspective';
import { deriveContainerEffect } from '../pages/workbench/model/containerEffect';
import { deriveDisplayHints } from '../pages/workbench/model/displayHints';
import { PerspectiveBanner } from '../pages/workbench/ui/PerspectiveSwitch';
import { filePerspectives, readingIdentity } from '../utils/readingIdentity';
import { computeCorrectionVersions, computeUserActiveStanceRelIds, convertMessagesToDemoModel } from '../utils/modelBridge';

const getContactIdentity = vi.hoisted(() => vi.fn());
vi.mock('../api', () => ({ api: { getContactIdentity } }));
afterEach(() => { cleanup(); getContactIdentity.mockReset(); });

const one = { id: 'first', username: '同名', createdAt: '' };
const two = { ...one, id: 'second' };
const actor = { id: 'owner', username: '登录者', createdAt: '' };
const text = (id: string, author = actor): Message => ({ id, content: id, contentType: 'TEXT', kind: 'TEXT',
  createdAt: '2026-12-01T00:00:00Z', createdBy: author });
const relation = (id: string, relationType: string, target: string, author: typeof one, sequence: number): Relation => ({
  id, relationType, createdBy: author, sequence, createdAt: '2026-12-0' + sequence + 'T01:00:00Z',
  sourceMessageId: null, targetRefs: [{ kind: 'message', messageId: target }],
});

it('matches stances and competing correction choices by account, without conflating identical names', () => {
  const left = { ...relation('left', 'CORRECT', 'base', one, 1), payload: { correctionBeforeContent: 'base', correctionAfterContent: '甲' } };
  const right = { ...relation('right', 'CORRECT', 'base', two, 2), payload: { correctionBeforeContent: 'base', correctionAfterContent: '乙' } };
  const relations = [left, right, relation('yes', 'AGREE', 'idea', one, 3), relation('no', 'DISAGREE', 'idea', two, 4)];
  const { messages, edges } = convertMessagesToDemoModel([text('base'), text('idea')], relations);
  for (const [person, value, stance] of [[one, '甲', 'agree'], [two, '乙', 'disagree']] as const) {
    const personalEffect = deriveContainerEffect({ messages, edges, relations, username: person, stakeCounts: {} });
    const corrections = computeCorrectionVersions(messages, edges, personalEffect.suppressed, person);
    expect(corrections.get('base')?.current?.content).toBe(value);
    expect(computeUserActiveStanceRelIds(edges, messages, person).get('idea')?.type).toBe(stance);
    const data = deriveDisplayHints({ messages, edges, relations, personalEffect, corrections, readStatus: new Map(),
      username: actor.username, userId: actor.id, perspective: person });
    expect(data.personalStances.get('idea')?.type).toBe(stance);
    expect(data.correctionHints.get('base')?.personal.content).toBe(value);
  }
  expect(computeUserActiveStanceRelIds(edges, messages, { ...one, id: 'missing' }).size).toBe(0);
});
it('does not attribute an unsigned legacy action to either namesake and still reads name-only files', () => {
  const readers = filePerspectives({ users: [one, two], relations: [{ author: '公论规则', authorId: 'system' }], messages: [
    { author: one.username, authorId: '' }, { author: '早期署名', authorId: '' },
  ] });
  expect(readers.map(entry => entry.id)).not.toContain('system');
  const twins = readers.filter(entry => entry.username === one.username);
  expect(twins).toEqual([one, two].map(({ id, username }) => ({ id, username, duplicateName: true })));
  expect(readingIdentity(readers.find(p => p.username === '早期署名'), null)).toBe('早期署名');
  expect(readingIdentity(twins[0], null)).toMatchObject({ id: one.id });
});

function Workbench({ owner = actor, offline = false }: { owner?: typeof actor; offline?: boolean }) {
  const location = useLocation(), navigate = useNavigate();
  const model = useWorkbenchPerspective(owner, offline, 'file', location, navigate);
  return <>
    <div data-testid="reading">{model.person?.id ?? 'default'}</div>
    <div data-testid="url">{location.pathname + location.search}</div>
    <button onClick={() => model.choose(two)}>换人</button>
    <button onClick={() => model.choose()}>清除</button>
    <PerspectiveBanner model={model} users={[]} />
  </>;
}
const initial = '/messages?msg=subject&locate=1&perspective=first';
it('discards a late response, preserves the focused message and revalidates the selected account', async () => {
  let finish!: (value: Participant) => void;
  getContactIdentity.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce(two);
  render(<MemoryRouter initialEntries={[initial]}><Workbench /></MemoryRouter>);
  const signal = getContactIdentity.mock.calls[0]![1] as AbortSignal;
  fireEvent.click(screen.getByText('换人'));
  await waitFor(() => expect(screen.getByTestId('reading')).toHaveTextContent(two.id));
  expect(signal.aborted).toBe(true);
  await act(async () => { finish(one); });
  expect(screen.getByTestId('reading')).toHaveTextContent(two.id);
  expect(screen.getByTestId('url')).toHaveTextContent('/messages?msg=subject&locate=1&perspective=second');
  expect(screen.getByRole('status')).toHaveTextContent(/操作账号 · 登录者/);
  fireEvent.click(screen.getByText('回到我的视角'));
  expect(screen.getByTestId('url').textContent).toBe('/messages?msg=subject&locate=1');
  expect(screen.getByTestId('reading')).toHaveTextContent('default');
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});
it('falls back to the actor when an identity is unavailable or resolves to a different account', async () => {
  getContactIdentity.mockResolvedValueOnce(two).mockResolvedValueOnce(one);
  render(<MemoryRouter initialEntries={[initial]}><Workbench /></MemoryRouter>);
  expect(await screen.findByRole('alert')).toHaveTextContent('找不到这位与会者');
  expect(screen.getByTestId('reading')).toHaveTextContent('default');
  fireEvent.click(screen.getByText('重试'));
  await waitFor(() => expect(screen.getByTestId('reading')).toHaveTextContent('first'));
});
it('does not resolve a site account from an imported file or rewrite its address and speaker', () => {
  render(<MemoryRouter initialEntries={['/viewer?perspective=first']}><Workbench offline /></MemoryRouter>);
  expect(screen.getByTestId('reading')).toHaveTextContent('default');
  fireEvent.click(screen.getByText('换人'));
  expect(screen.getByRole('status')).toHaveTextContent(/发言署名 · 登录者/);
  expect(screen.getByTestId('url')).toHaveTextContent('/viewer?perspective=first');
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
  expect(getContactIdentity).not.toHaveBeenCalled();
});
