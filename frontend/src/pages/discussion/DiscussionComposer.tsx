import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { participationCost, type FeedPreview, type Participation } from '@gonglun/core';
import { useAuth } from '../../context/AuthContext';
import { useReaderPoints } from '../../components/readerPoints';
import { api } from '../../api';
import { discussionSignInPath } from '../../utils/discussionRoutes';
import { actionNames, isVote, priceRules, publishDraft, waitText, type Draft, type PriceRules } from './participation';

const initial = (action: Participation): Draft => ({ action, content: '', points: '1' });
const draftKey = (owner: string | undefined, target?: FeedPreview) =>
  'gonglun:discussion-draft:' + JSON.stringify([owner ?? null, target?.id ?? null]);
function restore(key: string, actions: Participation[]): Draft | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (saved && actions.includes(saved.action) && typeof saved.content === 'string' && typeof saved.points === 'string')
      return { action: saved.action, content: saved.content, points: saved.points };
  } catch { /* Storage is optional for reading and writing locally. */ }
  return null;
}

type Props = {
  target?: FeedPreview; onSent: (id: string, action: Participation) => void;
  onStart?: () => void; onOriginalChanged?: () => void;
};

export default function DiscussionComposer({ target, onSent, onStart, onOriginalChanged }: Props) {
  const { user } = useAuth();
  const location = useLocation();
  const balance = useReaderPoints(user?.id);
  const choices: Participation[] = target ? ['reply', 'agree', 'disagree', 'reference'] : ['start'];
  if (target && user?.id === target.author.id) choices.push('recap');
  const key = draftKey(user?.id, target);
  const resume = !!user && new URLSearchParams(location.search).get('resume') === '1';
  const [ownDraft] = useState(() => restore(key, choices));
  const [visitorDraft] = useState(() => resume ? restore(draftKey(undefined, target), choices) : null);
  const saved = ownDraft ?? visitorDraft;
  const [draftChoice, setDraftChoice] = useState(!!ownDraft && !!visitorDraft);
  const [draft, setDraft] = useState(saved ?? initial(choices[0]!));
  const [open, setOpen] = useState(!target || !!saved);
  const [preview, setPreview] = useState(false);
  const [rules, setRules] = useState<PriceRules>();
  const [refresh, setRefresh] = useState(0);
  const [priceError, setPriceError] = useState('');
  const [failure, setFailure] = useState('');
  const [storageError, setStorageError] = useState(false);
  const [sending, setSending] = useState(false);
  const lock = useRef(false);
  const active = useRef(true);
  const input = useRef<HTMLTextAreaElement>(null);
  const { action, content } = draft;
  const vote = isVote(action);
  const points = Number(draft.points);
  const cost = rules && participationCost(action, !!content.trim(), points, rules);
  const invalid = vote && (!/^[1-9]\d*$/.test(draft.points) || !Number.isSafeInteger(points) || (cost && !Number.isSafeInteger(cost.total)));
  const available = balance?.available;
  const missing = cost && available != null ? Math.max(0, cost.total - available) : null;
  const eta = missing ? waitText(missing, balance?.timer ?? null) : '';
  const ready = !invalid && (!!content.trim() || vote) && content.length <= 50000;
  const editable = !sending && !preview && !draftChoice;
  const returnTo = discussionSignInPath(location);

  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => {
    if (!open) return;
    let current = true;
    setPriceError(''); setRules(undefined);
    api.getCurrentRules().then(priceRules).then(data => { if (current) setRules(data); })
      .catch(() => { if (current) setPriceError('暂时无法获取收费规则，草稿仍可编辑。'); });
    return () => { current = false; };
  }, [open, refresh]);

  useEffect(() => {
    if (!open) return;
    try {
      if (draft.content || isVote(draft.action)) sessionStorage.setItem(key, JSON.stringify(draft));
      else sessionStorage.removeItem(key);
      if (visitorDraft && !draftChoice) sessionStorage.removeItem(draftKey(undefined, target));
      setStorageError(false);
    } catch { setStorageError(true); }
  }, [key, draft, open, visitorDraft, draftChoice, target?.id]);

  function choose(next: Participation) {
    if (sending) return;
    onStart?.();
    setPreview(false); setFailure(''); setOpen(true);
    setDraft(current => ({ ...current, action: next, points: current.action === next ? current.points : '1' }));
    if (!isVote(next)) requestAnimationFrame(() => input.current?.focus());
  }
  async function send() {
    if (lock.current || !preview || !user || !rules || !ready || missing !== 0) return;
    lock.current = true; setSending(true); setFailure('');
    try {
      const id = await publishDraft(user.id, draft, rules, target);
      try { sessionStorage.removeItem(key); } catch { /* The transaction has already committed. */ }
      setDraft(initial(choices[0]!)); setOpen(!target); setPreview(false);
      if (active.current) onSent(id, action);
    } catch (error) {
      if (!active.current) return;
      const code = (error as { code?: string }).code;
      if (code === 'RULES_CHANGED') {
        setRefresh(value => value + 1); setPreview(false);
      } else if (code === 'DISCUSSION_CHANGED') {
        setPreview(false);
        onOriginalChanged?.();
      }
      setFailure(error instanceof Error ? error.message : '发送失败，请重试');
    } finally { lock.current = false; setSending(false); }
  }
  const label = actionNames[action];
  const note = action === 'recap' ? '可写下共识、仍有分歧的问题和下一步。小结代表发起人意见，原发言和结算保持不变。'
    : action === 'reference' ? '请写清来源和它支持或质疑的具体说法。'
      : action === 'start' ? '第一行写清问题，换行补充背景、选项或你准备如何作决定。'
        : vote ? '表态计入这篇原文的立场点数。附上理由会增加一条公开发言的费用。'
          : '只发布文字回应，不会替你投支持或反对。';
  return <section className="discussion-composer" aria-label={target ? '参与讨论' : '起草讨论'}>
    {target && <div className="reader-actions" role="group" aria-label="选择参与方式">
      {choices.map(choice => <button key={choice} type="button" disabled={sending || draftChoice && open}
        aria-pressed={open && choice === action} onClick={() => choose(choice)} data-action={choice}>{actionNames[choice]}</button>)}
    </div>}
    {open && <div className="reader-form">
      {draftChoice && visitorDraft && <div className="reader-correction">
        这个账号已有草稿。请选择保留哪一份。
        <div className="reader-row">
          <button type="button" onClick={() => { setDraft(visitorDraft); setDraftChoice(false); }}>使用刚才的访客草稿</button>
          <button type="button" onClick={() => setDraftChoice(false)}>保留账号草稿</button>
        </div>
      </div>}
      <div className="reader-row"><strong>{preview ? '发布前确认' : target ? label : '讨论原文'}</strong>
        {target && <button type="button" className="reader-quiet" disabled={sending}
          onClick={() => { setOpen(false); setPreview(false); }}>收起</button>}</div>
      {preview ? <div className="reader-preview">
        <p>{user?.username ?? '登录后'}将公开{label}{vote ? ` · 投入 ${points} 点` : ''}</p>
        {target && <p>回应 {target.author.username} 的原文 · 第 {target.revision} 版</p>}
        {content.trim() && <blockquote>{content.trim()}</blockquote>}
      </div> : <>
        <p className="reader-note">{note}</p>
        <textarea ref={input} aria-label={vote ? '理由（可选）' : '正文'} value={content} disabled={!editable}
          rows={!target ? 7 : vote ? 2 : 4} maxLength={50000}
          onChange={event => { setDraft({ ...draft, content: event.target.value }); setFailure(''); }}
          placeholder={vote ? '可以只表态，也可以写下理由…' : action === 'start' ? '例如，周五例会是否改为每两周一次？'
            : action === 'reference' ? '来源、时间、原始链接和你的说明…' : action === 'recap' ? '共识、分歧与下一步…' : '写下你的看法…'} />
        {vote && <label className="reader-amount">{label}投入 <input type="text" inputMode="numeric" disabled={!editable} value={draft.points}
          onChange={event => setDraft({ ...draft, points: event.target.value })} /> 点</label>}
      </>}
      {invalid && <p role="alert">投入须为有效正整数</p>}
      {!invalid && cost && <div className="reader-price">
        <div className="reader-row"><strong>发布需 {cost.total} 点</strong>
          {user && <span>{available == null ? '正在读取余额' : `可用 ${available} 点`}</span>}</div>
        <div className="reader-price-items">{[
          `协议费 ${cost.protocol}`, cost.value && `价值投入 ${cost.value}`, cost.wager && `立场投入 ${cost.wager}`,
          cost.review && `审核报酬预留 ${cost.review}`, cost.deposit && `审核自押 ${cost.deposit}`,
        ].filter(Boolean).map(item => <span key={item}>{item}</span>)}</div>
        <details><summary>这些点用在哪里？</summary>
          <p>本次会生成 {cost.messages} 条消息{cost.messages > 1 ? '（正文和关系各一条）' : ''}，每条收取协议费。{cost.value > 0 && '每条非表态消息以 1 点支持其讨论价值。'}
            {cost.review > 0 && '有正文时另预留审核报酬，并对审核通过自押。'}投入的点数会锁定，结算时可能获得分配或损失投入。</p>
        </details>
        {!!missing && <p className="reader-missing">还差 {missing} 点{eta && `，保持页面开启${eta}`}。余额足够后仍需手动确认。</p>}
      </div>}
      {priceError && <p role="alert">{priceError} <button className="reader-quiet" type="button" onClick={() => setRefresh(n => n + 1)}>重新读取</button></p>}
      {user && balance?.failed && <p role="alert">余额读取失败。<button type="button" className="reader-quiet"
        onClick={() => window.dispatchEvent(new Event('points-refresh'))}>重试</button></p>}
      {failure && <p role="alert">{failure}</p>}
      {storageError && <p role="alert">浏览器无法暂存草稿，请先复制正文再离开。</p>}
      <div className="reader-submit">
        {preview ? <>
          <button type="button" className="reader-quiet" disabled={sending} onClick={() => setPreview(false)}>继续编辑</button>
          {user ? <button className="reader-primary" type="button" disabled={!ready || !rules || missing !== 0 || sending}
            onClick={() => void send()}>{sending ? '正在发布…' : `确认发布${cost ? ` · ${cost.total} 点` : ''}`}</button> :
            <Link className="reader-primary" to="/login" state={{ returnTo }}>登录后继续</Link>}
        </> : <>
          <span>{storageError ? '草稿未保存' : content ? '草稿暂存于本标签页' : '预览免费，不会发布'}</span>
          <button className="reader-primary" type="button" disabled={!ready || sending || draftChoice}
            onClick={() => setPreview(true)}>{action === 'start' ? '预览讨论' : vote ? '预览表态' : '预览' + (action === 'reference' ? '依据' : action === 'recap' ? '小结' : '回复')}</button>
        </>}
      </div>
    </div>}
  </section>;
}
