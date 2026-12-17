import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { invitationPath } from '../../utils/discussionRoutes';
import { CopyPublicLink } from '../discussion/DiscussionShare';
import { RewardLine, RewardSummary } from './QuestionRewards';
import InvitationActions from './InvitationActions';
import { DecisionForm, useRewardSelection } from './RewardDecisions';
import { invitationItemMessage, invitationItemSlice, type InvitationItem, type InvitationView } from '@gonglun/core';

const labels = { question: '受邀原文', answer: '本人回答', supplement: '补答' } as const;
type Side = keyof typeof labels;

/** A long passage can be shared by many questions. Bound the repeated
 * previews only. Opening any one of them shows the entire pinned passage. */
function preview(text: string) {
  const head = text.slice(0, 128).replace(/[\uD800-\uDBFF]$/, '');
  const end = head.match(/^(?:[^\n]*\n){4}/)?.[0].length ?? head.length;
  return end === text.length ? text : text.slice(0, end).trimEnd() + '…';
}

function Context({ row, item, side, close }: {
  row: InvitationView; item: InvitationItem; side: Side; close: () => void;
}) {
  const container = useRef<HTMLParagraphElement>(null);
  const selected = useRef<HTMLElement>(null);
  const message = invitationItemMessage(row, item, side), fragment = item[side];
  const slice = message && fragment && invitationItemSlice(message, fragment);
  useLayoutEffect(() => {
    const field = container.current, mark = selected.current;
    if (field && mark) {
      field.scrollTop = mark.offsetTop - field.clientHeight / 3;
      field.parentElement?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [slice?.start, side]);
  if (!message?.text || !slice) return null;
  return <aside className="invite-item-context">
    <div className="reader-row">
      <strong>{labels[side]} · 第 {message.reference.revision} 版</strong>
      <CopyPublicLink path={invitationPath(row.id) + '?item=' + item.number} label={'复制第 ' + item.number + ' 问链接'} />
      <button type="button" className="reader-quiet" onClick={close}>收起上下文</button>
    </div>
    <p ref={container} tabIndex={0} className="invite-public-text">{message.text.slice(0, slice.start)}<mark ref={selected}>
      {slice.text}</mark>{message.text.slice(slice.end)}</p>
  </aside>;
}

function Pair({ row, item, disputed, pointed, control }: {
  row: InvitationView; item: InvitationItem; disputed: boolean; pointed: boolean; control?: ReactNode;
}) {
  const element = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    const pair = element.current;
    if (pointed && pair) pair.scrollIntoView?.({ block: pair.clientHeight > window.innerHeight - 140 ? 'start' : 'center' });
  }, [pointed]);
  const [active, setActive] = useState<Side>();
  const id = useId();
  const buttons = useRef<Partial<Record<Side, HTMLButtonElement | null>>>({});
  const title = '第 ' + item.number + ' 问';
  const reward = row.rewards?.[item.number - 1];
  function part(side: Side) {
    const fragment = item[side], message = invitationItemMessage(row, item, side);
    if (!message || !fragment) return null;
    const slice = invitationItemSlice(message, fragment);
    if (!slice) return <span className="reader-note">片段暂不可见</span>;
    const opened = side === active;
    const excerpt = preview(slice.text);
    const description = id + '-' + side;
    return <button type="button" className="invite-item-quote" aria-expanded={opened} aria-controls={opened ? id : undefined} aria-describedby={description}
      aria-label={title + ' · 查看' + labels[side] + '上下文'} ref={el => { buttons.current[side] = el; }}
      onClick={() => setActive(opened ? undefined : side)}>
      <span className="invite-item-caption">
        <strong>{side === 'question' ? title : side === 'answer' ? '回答' : '补答'}</strong>
        {side === 'question' && !reward && disputed && <span className="invite-status" data-state="disputed">{row.settlement === 'disputed' ? '有异议' : '曾有异议'}</span>}
        <span aria-hidden="true">{opened ? '收起 ↑' : excerpt === slice.text ? '上下文 ↓' : '展开原文 ↓'}</span>
      </span>
      <span id={description} className="invite-item-text">{excerpt}</span>
    </button>;
  }
  return <li ref={element} className="invite-item-pair" aria-label={title} aria-current={pointed ? 'location' : undefined}>
    <div className="invite-item-columns" data-answered={!!row.answer}>
      {part('question')}
      {row.answer && <div className="invite-item-response">
        {part('answer')}
        {part('supplement')}
        {!item.answer && !item.supplement && <span className="reader-note">{reward?.unavailable ? '关联回答暂不可见' :
          reward ? '尚未回答' : '未标注对应回答'}</span>}
      </div>}
    </div>
    {reward && <RewardLine row={row} reward={reward} control={control} />}
    {active && <div id={id}>
      <Context row={row} item={item} side={active} close={() => {
        buttons.current[active]?.focus();
        setActive(undefined);
      }} />
    </div>}
  </li>;
}

/** An explicit, separately signed decision is required for early payment. */
export default function ItemComparison({ row, owner, done }: { row: InvitationView; owner?: string; done: () => void }) {
  const [filter, setFilter] = useState<'all' | 'missing' | 'disputed' | 'active'>('all');
  const selection = useRewardSelection(row, owner);
  const [params] = useSearchParams();
  const pointed = params.get('item');
  const items = row.items;
  if (!items?.length || (!row.itemProgress && !row.rewards)) return null;
  const total = items.length, matched = row.itemProgress?.matched;
  const disputed = row.rewards ? row.rewards.filter(i => i.reviewStartsAt).map(i => i.number) :
    row.objection?.restricted ? [] : row.objection?.itemNumbers ?? [];
  const missing = items.filter(i => !i.answer && !i.supplement && !row.rewards?.[i.number - 1]?.unavailable);
  const active = row.rewards?.filter(i => i.dueAt).map(i => i.number);
  const recipient = row.rewards && row.state === 'answered' && owner === row.invitee.id;
  const visible = items.filter(item => selection.action ? selection.available.some(i => i.number === item.number) :
    filter === 'all' || (filter === 'active' ? active?.includes(item.number) :
    filter === 'disputed' ? disputed.includes(item.number) : missing.includes(item)));
  return <section className="invite-comparison" aria-label="逐项核对">
    <div className="reader-row">
      <h2>{row.answer ? '逐项核对' : '本次提问'}</h2>
      <span className="invite-progress">{row.answer && matched !== undefined ? '已对应 ' + matched + ' / ' + total + ' 问' : '共 ' + total + ' 问'}</span>
    </div>
    {row.rewards && <RewardSummary rewards={row.rewards} />}
    <p className="reader-note">{row.answer ? '点选片段查看上下文。标注只说明对应位置，是否正面回答还需结合全文判断。' :
      '点选问题可查看它在受邀原文中的位置。'}</p>
    {recipient ? <InvitationActions row={row} owner={owner} done={done} alternative={selection.toolbar}
      deciding={!!selection.action} /> : selection.toolbar}
    {!selection.action && row.answer && (!!missing.length || !!disputed.length || !!active?.length && active.length < total) &&
      <div className="invite-tabs" role="group" aria-label="筛选问题">
      <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>全部 {total}</button>
      {!!active?.length && active.length < total &&
        <button type="button" aria-pressed={filter === 'active'} onClick={() => setFilter('active')}>未结算 {active.length}</button>}
      {!!missing.length && <button type="button" aria-pressed={filter === 'missing'} onClick={() => setFilter('missing')}>
        {row.rewards ? '未答' : '未标注'} {missing.length}</button>}
      {!!disputed.length && <button type="button" aria-pressed={filter === 'disputed'} onClick={() => setFilter('disputed')}>涉及异议 {disputed.length}</button>}
    </div>}
    <ol>{visible.map(item => <Pair key={item.number} item={item} row={row} control={selection.control(item.number)}
      pointed={String(item.number) === pointed} disputed={disputed.includes(item.number)} />)}</ol>
    {selection.action && owner && <DecisionForm key={selection.action} id={row.id} selection={selection} owner={owner} done={done} />}
  </section>;
}
