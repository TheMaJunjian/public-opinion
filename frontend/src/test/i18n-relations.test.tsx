import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { setLocale } from '../i18n/messages';
import { relationDisplayName } from '../i18n/relations';
import { setTheme, THEMES, THEME_STORAGE_KEY } from '../theme/theme';
import CleanFilterPanel from '../components/CleanFilterPanel';
import DiscussionSummaries from '../components/graph/DiscussionSummaries';
import { RelationChoices } from '../pages/workbench/ui/RelationToolbar';
import { ALL_RELATION_TYPES } from '../pages/workbench/model/relationComposition';
import { renderRelationContentWithTargets } from '../pages/workbench/actions/messageRendering';
import { getPresentationSpec } from '../types';
import { getMessageTypeDetails, hasMetadataOnlyContent } from '../utils/messageDisplay';
import { convertMessagesToDemoModel, type DemoMessage } from '../utils/modelBridge';
import { getRelationMessageLabel, getRelationRecordContentLabel, getStoredRelationRecordLabel } from '../utils/attachedRelationLabels';
import { appendLocalComments } from '../utils/localCommentFeed';
import { createLocalMessageFile } from '../utils/localMessageFile';
import { archiveToWorkbenchSnapshot } from '../utils/workbenchProjection';
import { validateExportForViewing } from '../utils/exportArchive';

afterEach(async () => {
  cleanup();
  await setLocale('zh-CN', false);
  setTheme('opus-paper');
  localStorage.removeItem(THEME_STORAGE_KEY);
});

it('refreshes a summary edge in place when only the language changes', async () => {
  const { container } = render(<DiscussionSummaries
    summaries={[{ region: { key: 'replies', targetId: 'root', type: 'reply', collapsed: false, directCount: 30,
      x: 420, y: 200, width: 320, height: 300, headerHeight: 24 }, edges: [], recordIds: [] }]}
    boxes={{ root: { x: 0, y: 200, width: 320, height: 200 } }} labelObstacles={[]}
    messages={new Map()} selectedUnits={[]} clipFor={() => undefined} width={900} height={600} />);
  const edge = container.querySelector('[data-discussion-summary-text="replies"]');
  expect(edge).toHaveTextContent('汇总回复');
  await act(() => setLocale('en', false));
  expect(edge).toHaveTextContent('Reply group');
  await act(() => setLocale('zh-CN', false));
  expect(edge).toHaveTextContent('汇总回复');
});

it('translates presenter actions after reopening without translating identical custom references', async () => {
  const root = await appendLocalComments(createLocalMessageFile(), [{ id: 'a', text: 'A' }]);
  const { data } = await appendLocalComments(root.data, [{ id: 'b', text: '追问' }], {
    placement: { intent: '追问', targetId: root.data.messages[0].id },
  });
  const snapshot = archiveToWorkbenchSnapshot(validateExportForViewing(JSON.parse(JSON.stringify(data))).data);
  const graph = convertMessagesToDemoModel(snapshot.messages, snapshot.relations);
  const generated = graph.messages.find(row => row.id === data.relations[0].id)!;
  const custom = { ...generated, relationPayload: { label: '追问' } };
  await setLocale('en', false);
  for (const display of [getRelationRecordContentLabel, getRelationMessageLabel]) {
    expect(display(generated)).toBe('Follow-up');
    expect(display(custom)).toBe('追问');
  }
  expect(getStoredRelationRecordLabel(generated)).toBe('追问');
  expect(graph.edges[0].relationLabel).toBe('追问');
  expect(graph.messages.find(row => row.id === generated.sourceMessageId)?.content).toBe('追问');
});

it.each(THEMES)('switches relation controls in $id without toggling a choice or editing a draft', async theme => {
  setTheme(theme.id);
  const composer = {
    relationType: 'reply' as const, secondaryRelationType: 'answer', newMessageContent: '赞同', subType: null,
    setRelationType: vi.fn(), setSecondaryRelationType: vi.fn(), setNewMessageContent: vi.fn(),
    lastTagSecondaryRef: { current: '' }, lastDelegationSecondaryRef: { current: 'create' as const },
    savedTextOnTypeSwitchRef: { current: '' }, subTypeCustomBufferRef: { current: '' }, guideTargetIdRef: { current: null },
  };
  const { container } = render(<RelationChoices placement={theme.layout.relationControls} composer={composer} />);
  expect(screen.getByRole('button', { name: '回复' })).toHaveAttribute('aria-pressed', 'true');
  await act(() => setLocale('en', false));
  expect(screen.getByRole('button', { name: 'Reply' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getAllByRole('button')).toHaveLength(ALL_RELATION_TYPES.length);
  expect(container.textContent).not.toMatch(/\p{Script=Han}/u);
  expect(composer.setNewMessageContent).not.toHaveBeenCalled();
  expect(composer.setRelationType).not.toHaveBeenCalled();
  expect(composer.setSecondaryRelationType).not.toHaveBeenCalled();
  expect(getPresentationSpec('reply').label).toBe('回复');
  expect(relationDisplayName('REPLY')).toBe('Reply');
  expect(screen.getByRole('button', { name: 'Notify' })).toBeInTheDocument();
  expect(relationDisplayName('登录')).toBe('登录');
});

it('translates message type filters, including the selected rule, and keeps their data codes', async () => {
  await setLocale('en', false);
  const onAdd = vi.fn();
  const props = { matchCount: 0, totalCount: 0, onAdd, onRemove: vi.fn(), onUpdate: vi.fn(), onClear: vi.fn() };
  const { rerender } = render(<CleanFilterPanel {...props} active={false} filters={[]} />);
  fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
  fireEvent.click(screen.getByText('By message type'));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Reply' }));
  expect(screen.getByRole('dialog').textContent).not.toMatch(/\p{Script=Han}/u);
  fireEvent.click(screen.getByText('Confirm'));
  expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ kind: 'messageType', messageTypes: ['TEXT', 'REPLY'] }));
  rerender(<CleanFilterPanel {...props} active filters={[onAdd.mock.calls[0][0]]} />);
  expect(screen.getByText(/Text, Reply/)).toBeInTheDocument();
  await act(() => setLocale('zh-CN', false));
  expect(screen.getByText(/文本、回复/)).toBeInTheDocument();
});

it('hides only generated metadata and leaves authored tag labels and reasons untouched', async () => {
  const base: DemoMessage = { id: 'test', kind: 'relation', author: '登录', createdAt: '', content: '' };
  const recommendation: DemoMessage = { ...base, relationType: 'recommend', relationPayload: { subType: 'IMPORTANT' },
    parts: [{ id: 'reason', type: 'text', text: '重要' }] };
  const custom: DemoMessage = { ...base, relationType: 'recommend', relationPayload: { subType: 'CUSTOM', customLabel: '重要' } };
  for (const lang of ['en', 'zh-CN'] as const) {
    await setLocale(lang, false);
    expect(hasMetadataOnlyContent(recommendation)).toBe(true);
    expect(getMessageTypeDetails(recommendation).at(-1)?.label).toBe(lang === 'en' ? 'Important' : '重要');
    expect(getMessageTypeDetails(custom).at(-1)?.label).toBe('重要');
    const reply: DemoMessage = { ...base, relationType: 'reply', relationPayload: { label: 'question' }, content: 'question' };
    const display = (message: DemoMessage) => renderRelationContentWithTargets({ handleNavigateToMessage: vi.fn() }, message);
    const { container, rerender, unmount } = render(display(reply));
    expect(container.textContent).toBe(lang === 'en' ? 'Question' : '疑问');
    // The same words in authored text parts are content, even inside a relation.
    rerender(display({ ...reply, parts: [
      { id: 'body', type: 'text', text: 'question' }, { id: 'detail', type: 'text', text: '赞同' },
    ] }));
    expect(container.textContent).toBe('question赞同');
    unmount();
  }
});
