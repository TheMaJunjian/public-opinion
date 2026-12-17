import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { discussionPath } from '../../utils/discussionRoutes';
import PublishedAnswerPicker from './PublishedAnswerPicker';
import { invitationItemMessage, invitationItemSlice, type InvitationItem, type InvitationView } from '@gonglun/core';
import { textareaSelection } from '../../utils/partSelection';
import { composeAnswers, editDraft, emptyDraft, trimRange, type Draft, type PublishedDraft } from './fragmentDraft';

export type ResponseInput = {
  mode: 'items' | 'text' | 'published'; fields: Record<number, string>; free: Draft; published?: PublishedDraft;
};
export function initialResponse(): ResponseInput {
  return { mode: 'items', fields: {}, free: emptyDraft() };
}
export function responseDraft(row: InvitationView, input: ResponseInput) {
  if (input.mode === 'published') return input.published ?? emptyDraft();
  return row.items?.length && input.mode === 'items' ? composeAnswers(input.fields) : input.free;
}
const question = (row: InvitationView, item: InvitationItem) =>
  invitationItemSlice(row.question, item.question)?.text ?? '问题片段暂不可见';

function RewardHint({ row, number }: { row: InvitationView; number: number }) {
  const reward = row.rewards?.[number - 1];
  if (!reward) return null;
  const { objection } = reward;
  return <>
    <span className="reader-note">本问报酬 {reward.amount} 点</span>
    {objection && <span className="reader-note">异议&#x3000;{objection.restricted ? '理由暂不可见' : objection.reason ?? '理由暂不可见'}</span>}
  </>;
}

export function IssueChoices({ row, selected, change, reviewing }: {
  row: InvitationView; selected: number[]; change: (numbers: number[]) => void; reviewing: boolean;
}) {
  if (!row.items?.length) return null;
  return <fieldset className="invite-mark-list">
    <legend>{reviewing ? '裁决理由涉及哪些问题？' : '哪些问题有异议？'}（可选）</legend>
    {row.items.map(item => <label className="invite-check" key={item.number}>
      <input type="checkbox" checked={selected.includes(item.number)} onChange={e => change(e.target.checked
        ? [...selected, item.number].sort((a, b) => a - b) : selected.filter(n => n !== item.number))} />
      <span className="invite-item-text">第 {item.number} 问&#x3000;{question(row, item)}
        {!item.answer && !item.supplement && <span className="reader-note">&#x3000;未标注回答</span>}</span>
    </label>)}
    <p className="reader-note">留空表示针对整项邀请。{reviewing ? '裁决对整笔出资生效。' : '提出异议会暂停整笔支付。'}</p>
  </fieldset>;
}

export function AnswerEditor({ row, input, change, draft, canDispute, supplement }: {
  row: InvitationView; input: ResponseInput; change: (input: ResponseInput) => void; draft: Draft; canDispute: boolean; supplement: boolean;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const { fields, published } = input;
  const reusing = input.mode === 'published';
  const free = reusing ? draft : input.free;
  const items = row.items ?? [];
  const individual = items.length > 0 && input.mode === 'items';
  const placeholder = row.requirement === 'evidence' ? '请直接回答，并给出约定的依据。' : '请直接回答问题。';
  function updateFree(next: Draft) {
    if (reusing && published) change({ ...input, published: { ...published, marks: next.marks, notice: next.notice } });
    else change({ ...input, free: next });
  }
  function mark(number: number) {
    const range = trimRange(free.text, textareaSelection(free.text, field.current));
    if (!range) {
      updateFree({ ...free, notice: '请先在公开回应里选中对应的文字。' });
      field.current?.focus();
      return;
    }
    updateFree({ text: free.text, marks: [...free.marks.filter(m => m.number !== number), { number, range }]
      .sort((a, b) => a.number - b.number) });
  }
  const unmarked = items.filter(i => !draft.marks.some(m => m.number === i.number) && (row.rewards || !i.answer)).map(i => i.number);
  return <div className="invite-item-editor">
    <div className="invite-tabs" role="group" aria-label="回答方式">
      {!!items.length && <button type="button" aria-pressed={individual}
        onClick={() => change({ ...input, mode: 'items' })}>逐项填写</button>}
      <button type="button" aria-pressed={!individual && !reusing} onClick={() => change({ ...input, mode: 'text',
        free: input.free.text ? input.free : composeAnswers(fields) })}>{items.length ? '整段标注' : '写新回应'}</button>
      <button type="button" aria-pressed={reusing} onClick={() => change({ ...input, mode: 'published' })}>引用已有发言</button>
    </div>
    {!!items.length && !reusing && <p className="reader-note">{individual ? '只发布一条回应。可留空，提交前可预览合并结果。' :
      '在回应中选中文字，再点下方对应的问题。同一段可用于多问。'}
      {(individual ? free.text : Object.values(fields).some(Boolean)) && ' 两种写法各自保留草稿，只提交当前内容。'}</p>}
    {reusing && !published ? <PublishedAnswerPicker row={row} choose={next => change({ ...input, published: next })} /> :
      individual ? <>
      {items.map(item => <label className="invite-item-field" key={item.number}>
        <span className="invite-item-text">第 {item.number} 问&#x3000;{question(row, item)}</span>
        {row.objection?.itemNumbers?.includes(item.number) && <span className="invite-status" data-state="disputed">出资人提出异议</span>}
        <RewardHint row={row} number={item.number} />
        {item.answer && row.answer && <span className="reader-note">初答&#x3000;{invitationItemSlice(
          invitationItemMessage(row, item, 'answer') ?? row.answer, item.answer)?.text}</span>}
        <textarea rows={3} maxLength={30000} aria-label={'第 ' + item.number + ' 问的' + (supplement ? '补答' : '回答')}
          value={fields[item.number] ?? ''} placeholder={placeholder}
          onChange={e => change({ ...input, fields: { ...fields, [item.number]: e.target.value } })} />
      </label>)}
      {draft.text && <details className="invite-highlight"><summary>预览合并后的回应</summary>
        <p className="invite-public-text">{draft.text}</p></details>}
    </> : <>
      {reusing && published && <>
        <div className="reader-row">
          <Link className="invite-link" to={discussionPath(published.source.messageId)} target="_blank" rel="noopener noreferrer">
            第 {published.source.revision} 版 · 查看讨论 ↗</Link>
          <button type="button" className="invite-link" onClick={() => change({ ...input, published: undefined })}>换一条发言</button>
        </div>
        <p className="reader-note">将以这条完整发言作答，只新增回应关系。{!!items.length && (row.rewards ? '请选中文字并标注对应的问题。' : '选中文字后可标注对应的问题。')}</p>
        {published.hasCorrections && <p className="invite-warning">这条发言有更正记录，请核对引用的原文版本。</p>}
      </>}
      <label>{reusing ? '已选公开发言' : '公开回应'}
        <textarea ref={field} value={free.text} readOnly={reusing}
          onChange={e => updateFree(editDraft(free, e.target.value))} rows={reusing ? 7 : 5}
          maxLength={30000} placeholder={placeholder} />
      </label>
      {free.notice && <p role="status" className="invite-warning">{free.notice}</p>}
      {!!items.length && <ol className="invite-match-list">
        {items.map(item => {
          const number = item.number;
          const range = free.marks.find(m => m.number === number)?.range;
          return <li key={number}>
            <div className="invite-mark-row">
              <span className="invite-item-no">{number}</span>
              <span className="invite-item-text">{question(row, item)}</span>
              <button type="button" className="invite-link" onClick={() => mark(number)}
                aria-label={(range ? '重新对应第 ' : '对应第 ') + number + ' 问'}>{range ? '重新对应' : '对应选段'}</button>
            </div>
            {range && <div className="invite-mark-row">
              <span aria-hidden="true">↳</span>
              <span className="invite-item-text">{free.text.slice(range.start, range.end)}</span>
              <button type="button" className="reader-quiet" aria-label={'取消第 ' + number + ' 问的对应'}
                onClick={() => updateFree({ text: free.text, marks: free.marks.filter(m => m.number !== number) })}>取消对应</button>
            </div>}
          </li>;
        })}
      </ol>}
    </>}
    {!!items.length && (!reusing || published) && <p className="reader-note" role="status">
      本次已标注 {draft.marks.length} 问。{unmarked.length ? '第 ' + unmarked.join('、') + ' 问仍未标注。' : '每一问都有对应片段。'}
      {row.rewards && !!draft.marks.length && <>
        本次对应第 {draft.marks.map(m => m.number).join('、')} 问，涉及报酬 {draft.marks.reduce((sum, m) =>
          sum + (row.rewards?.[m.number - 1]?.amount ?? 0), 0)} 点。
      </>}
      {!row.rewards && draft.text.trim() && !!unmarked.length && (row.answer ? '本次是唯一一次补答。' :
        canDispute ? '提交后仅在出资人提出异议时可补答一次。' : '本次提交后无法再补答。')}
    </p>}
  </div>;
}
