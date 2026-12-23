import { translate } from '../../i18n/messages';
import { useTranslation } from '../../i18n/useTranslation';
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
  invitationItemSlice(row.question, item.question)?.text ?? translate('问题片段暂不可见');

function RewardHint({ row, number }: { row: InvitationView; number: number }) {
  const t = useTranslation();
  const reward = row.rewards?.[number - 1];
  if (!reward) return null;
  const { objection } = reward;
  return <>
    <span className="reader-note">{t('本问报酬 {0} 点', reward.amount)}</span>
    {objection && <span className="reader-note">{t('异议　{0}', objection.restricted ? t('理由暂不可见') : objection.reason ?? t('理由暂不可见'))}</span>}
  </>;
}

export function IssueChoices({ row, selected, change, reviewing }: {
  row: InvitationView; selected: number[]; change: (numbers: number[]) => void; reviewing: boolean;
}) {
  const t = useTranslation();
  if (!row.items?.length) return null;
  return <fieldset className="invite-mark-list">
    <legend>{t('{0}（可选）', reviewing ? t('裁决理由涉及哪些问题？') : t('哪些问题有异议？'))}</legend>
    {row.items.map(item => <label className="invite-check" key={item.number}>
      <input type="checkbox" checked={selected.includes(item.number)} onChange={e => change(e.target.checked
        ? [...selected, item.number].sort((a, b) => a - b) : selected.filter(n => n !== item.number))} />
      <span className="invite-item-text">{t('第 {0} 问　{1}', item.number, question(row, item))}{!item.answer && !item.supplement && <span className="reader-note">{t('　未标注回答')}</span>}</span>
    </label>)}
    <p className="reader-note">{t('留空表示针对整项邀请。{0}', reviewing ? t('裁决对整笔出资生效。') : t('提出异议会暂停整笔支付。'))}</p>
  </fieldset>;
}

export function AnswerEditor({ row, input, change, draft, canDispute, supplement }: {
  row: InvitationView; input: ResponseInput; change: (input: ResponseInput) => void; draft: Draft; canDispute: boolean; supplement: boolean;
}) {
  const t = useTranslation();
  const field = useRef<HTMLTextAreaElement>(null);
  const { fields, published } = input;
  const reusing = input.mode === 'published';
  const free = reusing ? draft : input.free;
  const items = row.items ?? [];
  const individual = items.length > 0 && input.mode === 'items';
  const placeholder = row.requirement === 'evidence' ? t('请直接回答，并给出约定的依据。') : t('请直接回答问题。');
  function updateFree(next: Draft) {
    if (reusing && published) change({ ...input, published: { ...published, marks: next.marks, notice: next.notice } });
    else change({ ...input, free: next });
  }
  function mark(number: number) {
    const range = trimRange(free.text, textareaSelection(free.text, field.current));
    if (!range) {
      updateFree({ ...free, notice: t('请先在公开回应里选中对应的文字。') });
      field.current?.focus();
      return;
    }
    updateFree({ text: free.text, marks: [...free.marks.filter(m => m.number !== number), { number, range }]
      .sort((a, b) => a.number - b.number) });
  }
  const unmarked = items.filter(i => !draft.marks.some(m => m.number === i.number) && (row.rewards || !i.answer)).map(i => i.number);
  return <div className="invite-item-editor">
    <div className="invite-tabs" role="group" aria-label={t('回答方式')}>
      {!!items.length && <button type="button" aria-pressed={individual}
        onClick={() => change({ ...input, mode: 'items' })}>{t('逐项填写')}</button>}
      <button type="button" aria-pressed={!individual && !reusing} onClick={() => change({ ...input, mode: 'text',
        free: input.free.text ? input.free : composeAnswers(fields) })}>{items.length ? t('整段标注') : t('写新回应')}</button>
      <button type="button" aria-pressed={reusing} onClick={() => change({ ...input, mode: 'published' })}>{t('引用已有发言')}</button>
    </div>
    {!!items.length && !reusing && <p className="reader-note">{individual ? t('只发布一条回应。可留空，提交前可预览合并结果。') :
      t('在回应中选中文字，再点下方对应的问题。同一段可用于多问。')}
      {(individual ? free.text : Object.values(fields).some(Boolean)) && t(' 两种写法各自保留草稿，只提交当前内容。')}</p>}
    {reusing && !published ? <PublishedAnswerPicker row={row} choose={next => change({ ...input, published: next })} /> :
      individual ? <>
      {items.map(item => <label className="invite-item-field" key={item.number}>
        <span className="invite-item-text">{t('第 {0} 问　{1}', item.number, question(row, item))}</span>
        {row.objection?.itemNumbers?.includes(item.number) && <span className="invite-status" data-state="disputed">{t('出资人提出异议')}</span>}
        <RewardHint row={row} number={item.number} />
        {item.answer && row.answer && <span className="reader-note">{t('初答　{0}', invitationItemSlice(
          invitationItemMessage(row, item, 'answer') ?? row.answer, item.answer)?.text)}</span>}
        <textarea rows={3} maxLength={30000} aria-label={t('第 {0} 问的{1}', item.number, supplement ? t('补答') : t('回答'))}
          value={fields[item.number] ?? ''} placeholder={placeholder}
          onChange={e => change({ ...input, fields: { ...fields, [item.number]: e.target.value } })} />
      </label>)}
      {draft.text && <details className="invite-highlight"><summary>{t('预览合并后的回应')}</summary>
        <p className="invite-public-text">{draft.text}</p></details>}
    </> : <>
      {reusing && published && <>
        <div className="reader-row">
          <Link className="invite-link" to={discussionPath(published.source.messageId)} target="_blank" rel="noopener noreferrer">{t('第 {0} 版 · 查看讨论 ↗', published.source.revision)}</Link>
          <button type="button" className="invite-link" onClick={() => change({ ...input, published: undefined })}>{t('换一条发言')}</button>
        </div>
        <p className="reader-note">{t('将以这条完整发言作答，只新增回应关系。')}{!!items.length && (row.rewards ? t('请选中文字并标注对应的问题。') : t('选中文字后可标注对应的问题。'))}</p>
        {published.hasCorrections && <p className="invite-warning">{t('这条发言有更正记录，请核对引用的原文版本。')}</p>}
      </>}
      <label>{reusing ? t('已选公开发言') : t('公开回应')}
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
                aria-label={range ? t('重新对应第 {0} 问', number) : t('对应第 {0} 问', number)}>{range ? t('重新对应') : t('对应选段')}</button>
            </div>
            {range && <div className="invite-mark-row">
              <span aria-hidden="true">↳</span>
              <span className="invite-item-text">{free.text.slice(range.start, range.end)}</span>
              <button type="button" className="reader-quiet" aria-label={t('取消第 {0} 问的对应', number)}
                onClick={() => updateFree({ text: free.text, marks: free.marks.filter(m => m.number !== number) })}>{t('取消对应')}</button>
            </div>}
          </li>;
        })}
      </ol>}
    </>}
    {!!items.length && (!reusing || published) && <p className="reader-note" role="status">{t('本次已标注 {0} 问。{1}', draft.marks.length, unmarked.length ? t('第 {0} 问仍未标注。', unmarked.join(t('、'))) : t('每一问都有对应片段。'))}{row.rewards && !!draft.marks.length && <>{t('本次对应第 {0} 问，涉及报酬 {1} 点。', draft.marks.map(m => m.number).join(t('、')), draft.marks.reduce((sum, m) =>
          sum + (row.rewards?.[m.number - 1]?.amount ?? 0), 0))}</>}
      {!row.rewards && draft.text.trim() && !!unmarked.length && (row.answer ? t('本次是唯一一次补答。') :
        canDispute ? t('提交后仅在出资人提出异议时可补答一次。') : t('本次提交后无法再补答。'))}
    </p>}
  </div>;
}
