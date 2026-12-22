import { useTranslation } from '../../i18n/useTranslation';
import { useRef, useState } from 'react';
import { invitationLimits } from '@gonglun/core';
import { textareaSelection, type TextRange } from '../../utils/partSelection';
import { editDraft, inReadingOrder, splitQuestions, trimRange, type Draft } from './fragmentDraft';

export default function QuestionEditor({ draft, change, readOnly = false }: {
  draft: Draft; change: (next: Draft) => void; readOnly?: boolean;
}) {
  const t = useTranslation();
  const field = useRef<HTMLTextAreaElement>(null);
  const [selecting, setSelecting] = useState(false);
  const { text, marks } = draft;
  function warn(notice: string) { change({ ...draft, notice }); }
  function setQuestions(ranges: TextRange[]) {
    if (ranges.length > invitationLimits.items) {
      warn(t('一次最多标注 {0} 问。请手动选取重点片段。', invitationLimits.items));
      return;
    }
    change({ text, marks: inReadingOrder(ranges) });
  }
  function split(by: 'line' | 'punctuation') {
    const ranges = splitQuestions(text, by);
    if (ranges.length < 2) {
      warn(by === 'line' ? t('请把不同问题分行写，或手动选中片段。') : t('请用问号分隔问题，或手动选中片段。'));
      return;
    }
    setQuestions(ranges);
  }
  function add() {
    const selected = trimRange(text, textareaSelection(text, field.current));
    if (!selected) { warn(t('请先选中一段问题文字。')); field.current?.focus(); return; }
    if (marks.some(({ range }) => range.start < selected.end && range.end > selected.start)) {
      warn(t('选中的文字与已有问题重叠。可以先移除原来的标注。'));
      return;
    }
    setQuestions([...marks.map(m => m.range), selected]);
  }
  return <div className="invite-item-editor">
    {(!readOnly || selecting) && <label>{readOnly ? t('在受邀原文中选取问题') : t('公开问题')}
      <textarea rows={readOnly ? 6 : 4} ref={field} readOnly={readOnly} maxLength={30000}
        placeholder={t('写清想了解什么，以及需要对方提供的依据。可以每行写一问。请勿填写私人联系方式。')}
        value={text} onChange={e => change(editDraft(draft, e.target.value, true))} /></label>}
    <div className="invite-links invite-mark-tools" role="group" aria-label={t('逐项提问')}>
      <span className="reader-note">{t('逐项提问（可选）')}</span>
      <button type="button" className="invite-link" disabled={!text.trim()} onClick={() => split('line')}>{t('按行拆分')}</button>
      <button type="button" className="invite-link" disabled={!text.trim()} onClick={() => split('punctuation')}>{t('按问号拆分')}</button>
      {readOnly && !selecting ? <button type="button" className="invite-link" onClick={() => setSelecting(true)}>{t('手选问题片段')}</button> :
        <button type="button" className="invite-link" disabled={!text.trim()} onClick={add}>{t('选为一问')}</button>}
      {selecting && <button type="button" className="reader-quiet" onClick={() => setSelecting(false)}>{t('收起选区')}</button>}
    </div>
    {draft.notice && <p role="status" className="invite-warning">{draft.notice}</p>}
    {!!marks.length && <div className="invite-mark-list">
      <div className="reader-row">
        <strong aria-live="polite">{t('共 {0} 问', marks.length)}</strong>
        <button type="button" className="reader-quiet" onClick={() => setQuestions([])}>{t('清除标注')}</button>
      </div>
      <ol>{marks.map(({ number, range }) => <li className="invite-mark-row" key={number}>
        <span className="invite-item-no">{number}</span>
        <span className="invite-item-text">{text.slice(range.start, range.end)}</span>
        <button type="button" className="reader-quiet" aria-label={t('移除第 {0} 问', number)}
          onClick={() => setQuestions(marks.filter(m => m.number !== number).map(m => m.range))}>{t('移除')}</button>
      </li>)}</ol>
      <p className="reader-note">{t('按原文顺序编号，未标注的文字仍会保留。对方可以逐项回答，费用按一次邀请计算。')}</p>
    </div>}
  </div>;
}
