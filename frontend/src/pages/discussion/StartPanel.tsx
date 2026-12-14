import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import DiscussionText, { discussionText, jumpTo, useReadingLength } from './DiscussionText';
import ReaderPrice from './ReaderPrice';
import type { useParticipationQuote } from './useParticipationQuote';
import './start-panel.css';

type Props = {
  content: string;
  author?: string;
  change: (value: string) => void;
  edit: () => void;
  sending: boolean;
  preview: boolean;
  outlineOnly: boolean;
  quote: ReturnType<typeof useParticipationQuote>;
  ruleNotice: ReactNode;
  guest: ReactNode;
  wait: ReactNode;
  errors: ReactNode;
  submit: ReactNode;
};

function Examples({ id, open }: { id: string; open: boolean }) {
  return <section className="start-examples" id={id} data-open={open} aria-label="示例问题">
    <dl>
      <dt>提出建议</dt>
      <dd>阅览室是否应在周末开放？<br />说明谁会受益、需要哪些人手、可以试行多久。</dd>
      <dt>征集意见</dt>
      <dd>空地改成小花园还是停车位？<br />列出选项和限制，邀请大家说说取舍。</dd>
      <dt>核实说法</dt>
      <dd>下个月公交末班车要提前吗？<br />给出消息原文和出处，说清楚还缺什么证据。</dd>
    </dl>
  </section>;
}

export default function StartPanel({ author, content, preview, change, edit, sending, quote, outlineOnly,
  ruleNotice, guest, wait, errors, submit }: Props) {
  const { cost, missing, available } = quote;
  const uid = useId();
  const [examples, setExamples] = useState(false);
  const article = useRef<HTMLElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const wasPreview = useRef(false);
  const caret = useRef<[number, number]>();
  const text = discussionText(content, author ?? '你的账号', '讨论');
  const { paragraph, long } = useReadingLength(preview ? text.body : undefined);
  useLayoutEffect(() => {
    if (preview) {
      article.current?.focus({ preventScroll: true });
      const top = article.current?.getBoundingClientRect().top;
      if (top != null && (top < 0 || top > window.innerHeight - 120))
        article.current?.scrollIntoView?.({ block: 'start' });
    } else if (wasPreview.current && (document.activeElement === document.body || actions.current?.contains(document.activeElement))) {
      field.current?.focus();
      if (caret.current) field.current?.setSelectionRange(...caret.current);
    }
    wasPreview.current = preview;
  }, [preview]);

  return <section className="start-panel reader-card" aria-label="起草讨论">
    <header className="reader-row">
      {preview ? <strong>发布前确认</strong> : <h1>发起讨论</h1>}
      <span className="reader-note">{preview ? '确认后公开，任何人可读' : '起草与预览免费'}</span>
    </header>
    <div className="start-side">
      <aside aria-label="发布条件">
        {ruleNotice}
        {!cost && !quote.priceError && <p className="reader-note">正在读取收费规则…</p>}
        <ReaderPrice quote={quote} summary={cost && !preview ?
          `协议费 ${cost.protocol} 点 · 锁定 ${cost.total - cost.protocol} 点` : undefined}>
          {cost && !!missing && available != null &&
            <progress aria-label="发布点数" max={cost.total} value={available} />}
        </ReaderPrice>
        {guest}
      </aside>
      {!preview && <Examples id={uid + '-examples'} open={examples} />}
    </div>
    {!preview && <div className="start-caption reader-row">
      <label htmlFor={uid}>第一行写标题，换行补充背景</label>
      <button type="button" aria-expanded={examples} aria-controls={uid + '-examples'}
        onClick={() => setExamples(!examples)}>写作参考</button>
    </div>}
    <div className="start-editor">
      {preview ? <article aria-label="讨论预览" className="discussion-original" tabIndex={-1} ref={article}>
        <div className="reader-byline"><strong>{author ?? '你的账号'}</strong><span>讨论</span><span>仅预览</span></div>
        <DiscussionText {...text} paragraph={paragraph}>
          {long && <div className="reader-row">
            <button className="reader-quiet reader-jump" type="button" disabled={sending} onClick={edit}>返回修改</button>
            <button className="reader-quiet reader-jump" type="button" onClick={() => jumpTo(actions.current)}>
              跳到文末 <span aria-hidden="true">↓</span>
            </button>
          </div>}
        </DiscussionText>
      </article> : <div className="reader-form">
        <textarea id={uid} aria-label="正文" value={content} rows={9} maxLength={50000} ref={field} disabled={sending}
          aria-describedby={uid + '-tip'} onChange={event => change(event.target.value)}
          onBlur={event => { caret.current = [event.target.selectionStart, event.target.selectionEnd]; }}
          placeholder={'例如，例会要改成隔周一次吗？\n\n你希望大家回应哪些具体问题？'} />
        <div className="reader-row reader-note" id={uid + '-tip'}>
          <span>{!text.hasTitle ? '第一行超过标题长度，标题将显示账号名。可提前换行。'
            : '发布后任何人可读、回应和引用。'}</span>
          {content.length >= 45000 && <span>{content.length} / 50000</span>}
        </div>
        {outlineOnly && <p className="reader-note">请在提纲下写下内容，可以删去用不到的标题。</p>}
      </div>}
      <div ref={actions} tabIndex={-1} role="group" aria-label={preview ? '预览操作' : '起草操作'}>
        {preview && long && cost && <p className="reader-note">发布后公开可读。需 {cost.total} 点，其中协议费 {cost.protocol} 点。</p>}
        {errors}
        {submit}
        {wait}
      </div>
    </div>
  </section>;
}
