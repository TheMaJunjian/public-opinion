import { locales } from '../../i18n/locales';
import { useLocale, useTranslation } from '../../i18n/useTranslation';
import { lazy, Suspense, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { participationCost, type DiscussionBalance, type DiscussionTerms, type FeedPreview, type Participation } from '@gonglun/core';
import { useAuth } from '../../context/AuthContext';
import { ReaderGraphContext, type ReaderPreview } from '../../context/ReaderGraphContext';
import ReaderPrice from './ReaderPrice';
import GuestEntry from './GuestEntry';
import GraphLink from './GraphLink';
import { useParticipationQuote } from './useParticipationQuote';
import { discussionSignInPath } from '../../utils/discussionRoutes';
import { actionNames, isVote, publicText, publishDraft, reasonCost, type Draft } from './participation';
import { ParticipationOptions, ReasonChoice, VotePreview } from './ParticipationOptions';
import { useResumePanel } from './useResumePanel';
import { draftKey, readDraft, reportLateResult, restoreDraft, startReminder, stopReminder, storeDraft, useDraftReminder, useDraftSubmission, useLateResult } from './draftStorage';

const StartPanel = lazy(() => import('./StartPanel'));
const DraftChoice = lazy(() => import('./DraftChoice'));
const initial = (action: Participation): Draft => ({ action, content: '', points: '1' });
// A template becomes authored text when inserted. Only recognize it on later
// visits, including a reload in another language. Never rewrite an existing draft.
const outlineLines = new Set<string>(Object.values(locales).flatMap(item => [...item.recap]));

type Props = {
  target?: FeedPreview; terms?: DiscussionTerms; stance?: DiscussionBalance | null;
  hasNotice?: boolean;
  onSent: (id: string, receipt: string) => void;
  onStart?: () => void; onOriginalChanged?: () => void;
  onGraphPreview?: (preview: ReaderPreview | null) => void;
  holdConfirmation?: boolean;
};

export default function DiscussionComposer(props: Props) {
  const t = useTranslation();
  const { user } = useAuth();
  const key = draftKey(user?.id, props.target?.id);
  const submission = useDraftSubmission(key);
  if (submission.elsewhere) return <p role="status" className="reader-note">{t('正在发布这份草稿，请稍候。')}</p>;
  return <Editor {...props} storageKey={key} submission={submission} />;
}

function Editor({ target, terms, stance, hasNotice, onSent, onStart, onOriginalChanged, onGraphPreview, holdConfirmation,
  storageKey: key, submission }:
  Props & { storageKey: string; submission: ReturnType<typeof useDraftSubmission> }) {
  const t = useTranslation();
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const journey = useContext(ReaderGraphContext);
  const trip = journey && journey.id === target?.id && journey.owner === user?.id ? journey : undefined;
  const [incoming] = useState(() => trip?.editor);
  const choices: Participation[] = target ? ['reply', 'agree', 'disagree', 'reference'] : ['start'];
  if (target && user?.id === target.author.id) choices.push('recap');
  const params = new URLSearchParams(location.search);
  const resume = !!user && (params.get('resume') === '1' || !!trip && (location.state?.resumeGuest === true || !!trip.choosingDraft));
  const [ownDraft] = useState(() => restoreDraft(readDraft(key), choices));
  const guestKey = draftKey(undefined, target?.id);
  const [visitorDraft, setVisitorDraft] = useState(() => resume ? restoreDraft(readDraft(guestKey), choices) : null);
  const saved = incoming?.draft ?? ownDraft ?? visitorDraft;
  const panel = useResumePanel(!!target && !!saved && (location.state?.resumeDraft === true ||
    location.state?.returnedFromAuth === true || resume && params.get('intent') !== 'follow'));
  const [draftChoice, setDraftChoice] = useState(!!ownDraft && !!visitorDraft &&
    (!!visitorDraft.content.trim() || isVote(visitorDraft.action)));
  const [draft, setDraft] = useState(saved ?? initial(choices[0]!));
  const [checkingPrice, setCheckingPrice] = useState(incoming?.checkingPrice ?? false);
  const [open, setOpen] = useState(incoming?.open ?? (!target || !!saved));
  const [previewVersion, setPreviewVersion] = useState(incoming?.preview ? incoming.version : undefined);
  const [previewRequested, requestPreview] = useState(!!incoming?.preview && incoming.revision === target?.revision);
  const [failure, setFailure] = useState('');
  const [storageError, setStorageError] = useState(false);
  const [previousQuote, setPreviousQuote] = useState<ReturnType<typeof stopReminder>>();
  const reminder = useDraftReminder(user?.id);
  const { sending } = submission;
  const parked = useRef<string | null>();
  const active = useRef(true);
  const input = useRef<HTMLTextAreaElement>(null);
  const { action, content } = draft;
  const vote = isVote(action);
  const points = Number(draft.points);
  const text = publicText(draft);
  const keepReason = vote && !!content.trim() && !text;
  const quote = useParticipationQuote(open && !draftChoice, user?.id, action, terms, !!text, points);
  const { rules, prices, cost, missing } = quote;
  const alone = vote && prices ? participationCost(action, false, points, prices).total : undefined;
  const extra = vote && prices ? reasonCost(prices) : undefined;
  const prior = (action === 'agree' ? stance?.pro : stance?.con)?.points ?? 0;
  const invalid = vote && (!/^[1-9]\d*$/.test(draft.points) || !Number.isSafeInteger(points + prior) || (cost && !Number.isSafeInteger(cost.total)));
  const locale = useLocale();
  const outlineOnly = /^[【[]/.test(text) && text.split('\n').every(line =>
    !line.trim() || outlineLines.has(line.trim()));
  const changed = target && draft.revision != null && draft.revision !== target.revision;
  const ready = !changed && !invalid && !outlineOnly && (!!text || vote) && content.length <= 50000;
  const version = rules?.version ?? terms?.version;
  const protocolFee = rules?.protocolFee ?? terms?.protocolFee;
  const repriced = previewVersion != null && version != null && (rules ? previewVersion !== version : previewVersion < version);
  const preview = previewRequested && !repriced && ready;
  function setPreview(value: boolean) {
    setPreviewVersion(value ? version : undefined);
    requestPreview(value);
  }
  const editable = !sending && !preview && !draftChoice;
  const returnTo = discussionSignInPath(location);

  useLateResult(result => {
    if ((result.stopped || result.verified) && result.owner === user?.id) {
      setPreview(false); setFailure('');
    }
    if (result.recoveredKey !== key) return;
    setPreview(false); setFailure(''); setPreviousQuote(undefined);
    if (storageError || draftChoice) return;
    const latest = restoreDraft(readDraft(key), choices);
    setDraft(latest ?? initial(choices[0]!));
    setCheckingPrice(false); setOpen(!target);
  });

  useLayoutEffect(() => {
    const returning = !active.current;
    active.current = true;
    if (user) {
      const previous = stopReminder(user.id, target?.id);
      if (previous) setPreviousQuote(previous);
    }
    if (returning) {
      // An ordinary history return still invalidates the confirmation. Only a
      // direct trip to this discussion's graph can supply a current rehearsal.
      const linked = trip?.editor;
      setFailure(''); quote.reload();
      const current = readDraft(key);
      const visitor = draftChoice ? readDraft(guestKey) : null;
      if (current === undefined || visitor === undefined) setStorageError(true);
      requestPreview(!!linked?.preview && linked.revision === target?.revision);
      setPreviewVersion(linked?.version);
      if (linked) {
        setDraft(linked.draft); setCheckingPrice(linked.checkingPrice); setOpen(linked.open);
        setDraftChoice(false);
      } else if (draftChoice && current !== undefined && visitor !== undefined) {
        // Another visit may have resolved this choice without changing the
        // account draft, so check both copies before offering either again.
        const account = restoreDraft(current, choices);
        const guest = restoreDraft(visitor, choices);
        setVisitorDraft(guest); setDraftChoice(!!account && !!guest);
        setDraft(account ?? guest ?? initial(choices[0]!));
        setOpen(!target || !!account || !!guest);
      } else if (current !== undefined && parked.current !== undefined && current !== parked.current) {
        const latest = restoreDraft(current, choices);
        setDraft(latest ?? initial(choices[0]!));
        setCheckingPrice(false);
        setOpen(!target || !!latest); setDraftChoice(false);
      }
    }
    return () => { active.current = false; parked.current = readDraft(key); };
  }, [key]);
  useLayoutEffect(() => {
    if (!trip || !target || !active.current) return;
    trip.choosingDraft = draftChoice;
    trip.editor = draftChoice || sending ? undefined : {
      draft: { ...draft, revision: draft.revision ?? target.revision }, revision: target.revision,
      open, checkingPrice, preview, version: preview ? version : undefined,
    };
  }, [trip, target, draft, open, preview, checkingPrice, version, draftChoice, sending]);
  useEffect(() => {
    if (previewRequested && (!ready || repriced)) {
      setPreview(false);
      if (repriced) setFailure(t('收费规则已更新，请核对费用后重新预览。'));
    } else if (preview && previewVersion == null && version != null) setPreviewVersion(version);
  }, [previewRequested, ready, repriced, preview, previewVersion, version]);
  const targetId = target?.id, revision = target?.revision;
  useLayoutEffect(() => {
    if (!onGraphPreview || !targetId || !revision || !open || !preview || draftChoice || action === 'start' || protocolFee == null) return;
    onGraphPreview({ target: targetId, revision, action, content: text, points, protocolFee });
    return () => onGraphPreview(null);
  }, [onGraphPreview, targetId, revision, open, preview, action, text, points, draftChoice, protocolFee]);
  useEffect(() => {
    if (!open || draftChoice || !active.current) return;
    try {
      // Looking at the minimum price alone should not create a saved stance.
      const keep = draft.content || isVote(draft.action) && !checkingPrice;
      storeDraft(key, keep ? { ...draft, revision: draft.revision ?? target?.revision } : null);
      if (visitorDraft) { storeDraft(guestKey, null); setVisitorDraft(null); }
      setStorageError(false);
    } catch { setStorageError(true); }
  }, [key, guestKey, draft, open, visitorDraft, draftChoice, checkingPrice, target?.revision]);

  function choose(next: Participation) {
    if (sending) return;
    onStart?.();
    setPreview(false); setFailure(''); setPreviousQuote(undefined); setOpen(true);
    if (next !== action) setCheckingPrice(isVote(next));
    setDraft(current => ({ ...current, action: next, points: current.action === next ? current.points : '1' }));
    if (!isVote(next)) {
      const origin = document.activeElement;
      requestAnimationFrame(() => {
        if (active.current && document.activeElement === origin) input.current?.focus();
      });
    }
  }
  function readWhileWaiting() {
    if (!user || !rules || !cost || !missing || !ready || draftChoice || sending || storageError) return;
    if (checkingPrice && !rememberAction()) return;
    if (!startReminder(user.id, target?.id, draft, cost.total, rules.version)) {
      setFailure(t('提醒未保存，请先复制草稿再离开。'));
      return;
    }
    setCheckingPrice(false);
    if (location.state?.fromFeed) navigate(-1);
    else navigate('/');
  }
  function rememberAction() {
    // An empty text editor is normally not a draft. On an explicit trip to
    // sign-in, carry the action too so the user can start writing on return.
    try {
      storeDraft(key, { ...draft, revision: draft.revision ?? target?.revision });
      return true;
    } catch { setStorageError(true); return false; }
  }
  function insertOutline() {
    if (content || !editable || action !== 'recap') return;
    const recapOutline = locales[locale].recap.join('\n\n\n') + '\n';
    setDraft({ ...draft, content: recapOutline });
    requestAnimationFrame(() => {
      const start = recapOutline.indexOf('\n') + 1;
      input.current?.focus();
      input.current?.setSelectionRange(start, start);
    });
  }
  async function send() {
    if (!preview || holdConfirmation || !user || !rules || !cost || !ready || missing !== 0 || !submission.begin()) return;
    setFailure('');
    if (trip) trip.editor = undefined;
    try {
      const id = await publishDraft(user.id, draft, rules, target);
      // A paid stance must never reappear as a second pending stance. Only its
      // unsubmitted text can survive, as an independently priced ordinary reply.
      const next = keepReason ? { ...initial('reply'), content, omitReason: true, revision: target?.revision } : initial(choices[0]!);
      let stored = true;
      try {
        storeDraft(key, null);
        if (keepReason) storeDraft(key, next);
      } catch { stored = false; }
      const notice = action === 'recap' ? t('发起人小结已发布。') : action === 'start' ?
        t('讨论已发布，本次共占用 {0} 点。', cost.total) :
        t('已公开发布。本次{0}{1}，共占用 {2} 点。', label, vote ? t(' {0} 点', cost.wager) : '', cost.total);
      const receipt = notice + (keepReason ? t('理由未发布。') : '') + (!stored ? t('草稿未能更新，请勿重复发布。') :
        keepReason ? t('可在「回复」中继续编辑，另行发布时计费。') : '');
      if (!active.current) return reportLateResult({ owner: user.id, id, receipt });
      setStorageError(!stored); setDraft(next); setOpen(!target || keepReason && !stored); setPreview(false); setPreviousQuote(undefined);
      onSent(id, receipt);
    } catch (error) {
      if (!active.current) return reportLateResult({ owner: user.id, id: target?.id });
      if ((error as { unknownOutcome?: boolean }).unknownOutcome) { setPreview(false); return; }
      const code = (error as { code?: string }).code;
      if (code === 'PENDING_DISCUSSION') { setPreview(false); return; }
      if (code === 'RULES_CHANGED') {
        quote.reload(); setPreview(false);
      } else if (code === 'DISCUSSION_CHANGED') {
        setPreview(false);
        onOriginalChanged?.();
      }
      setFailure(error instanceof Error ? error.message : t('发送失败，请重试'));
    } finally { submission.end(); }
  }
  if (draftChoice && visitorDraft) return <section className={target ? 'discussion-composer' : 'reader-card'} ref={panel} aria-label={t('核对两份草稿')}>
    {!target && <h1>{t('发起讨论')}</h1>}
    <Suspense fallback={<p role="status">{t('正在读取两份草稿…')}</p>}>
      <DraftChoice visitor={visitorDraft} account={draft} choose={value => { setDraft(value); setDraftChoice(false); }} />
    </Suspense>
  </section>;
  const label = actionNames[action];
  const previewLabel = !target ? t('预览讨论') : vote ? t('预览表态')
    : action === 'reference' ? t('预览依据') : action === 'recap' ? t('预览小结') : t('预览回复');
  const ruleNotice = previousQuote && rules && previousQuote.version !== rules.version && cost && cost.total !== previousQuote.total &&
    <p className="reader-correction">{t('上次预估为 {0} 点，收费规则已更新。请重新核对费用。', previousQuote.total)}</p>;
  const guest = !user && rules && cost && !invalid && !storageError &&
    <GuestEntry total={cost.total} initialGrant={rules.initialGrant} preview={preview}
      returnTo={returnTo} remember={rememberAction} />;
  const wait = !!missing && user && ready && !storageError && !draftChoice && !sending && <div className="reader-later">
    <button type="button" onClick={readWhileWaiting}>{reminder ? t('改为提醒这份草稿') : t('先去读讨论')}</button>
    <span>{reminder ? t('上一份仍保留在首页。') : t('点数够了，在本标签页提醒你。')}</span>
  </div>;
  const errors = <>
    {failure && <p role="alert">{failure}</p>}
    {storageError && <p role="alert">{t('浏览器无法暂存草稿，请先复制正文再离开。')}</p>}
  </>;
  const submit = <div className="reader-submit">
    {preview ? <>
      <button type="button" className="reader-quiet" disabled={sending} onClick={() => setPreview(false)}>{t('继续编辑')}</button>
      {target && user && !sending && location.pathname === '/discussion' && <GraphLink id={target.id}>{t('在消息图中预览')}</GraphLink>}
      {user ? <button className="reader-primary" type="button" disabled={holdConfirmation || !ready || !rules || missing !== 0 || sending}
        onClick={() => void send()}>{sending ? t('正在发布…') : t('确认发布{0}', cost ? t(' · {0} 点', cost.total) : '')}</button> :
        <Link className="reader-primary" to="/login" state={{ returnTo }}
          onClick={event => { if (!rememberAction()) event.preventDefault(); }}>{t('登录后继续')}</Link>}
    </> : <>
      <span>{storageError ? t('草稿未保存') : content || !target ? t('草稿暂存于本标签页') : t('预览免费，不会发布')}</span>
      <button className="reader-primary" type="button" disabled={!ready || sending || draftChoice}
        onClick={() => { setCheckingPrice(false); setPreview(true); }}>{sending ? t('正在发布…') : previewLabel}</button>
    </>}
  </div>;
  if (!target) return <Suspense fallback={<p className="reader-card" role="status">{t('正在打开草稿…')}</p>}>
    <StartPanel content={content} author={user?.username} preview={preview} quote={quote}
      sending={sending} edit={() => setPreview(false)}
      change={value => { setDraft({ ...draft, content: value }); setFailure(''); }}
      guest={guest} wait={wait} ruleNotice={ruleNotice} errors={errors} submit={submit} outlineOnly={outlineOnly} />
  </Suspense>;
  const note = action === 'recap' ? t('最新小结会显示在原文下方。小结代表发起人意见，原发言和结算保持不变。')
    : action === 'reference' ? t('请写清来源和它支持或质疑的具体说法。')
      : vote ? t('表态计入这篇原文的立场点数。{0}', extra != null && !content.trim() ? t('附上理由另需 {0} 点。', extra) : '')
        : t('只发布文字回应，不会替你投支持或反对。');
  return <section className="discussion-composer" ref={panel} aria-label={t('参与讨论')}>
    <ParticipationOptions choices={choices} active={open ? action : undefined} prices={prices} showHint={!hasNotice}
      owner={user?.id} disabled={sending} choose={choose} />
    {open && <div className="reader-form">
      <div className="reader-row"><strong>{preview ? t('发布前确认') : label}</strong>
        <button type="button" className="reader-quiet" disabled={sending}
          onClick={() => { setOpen(false); setPreview(false); }}>{t('收起')}</button></div>
      {changed && !draftChoice && <div className="reader-correction" role="status">{t('草稿针对第 {0} 版，原文现为第 {1} 版。请先核对上方原文。', draft.revision, target.revision)}<button type="button" className="reader-quiet" onClick={() => setDraft({ ...draft, revision: target.revision })}>{t('已核对第 {0} 版', target.revision)}</button>
      </div>}
      {preview ? <div className="reader-preview">
        <p>{t('{0}将公开{1}{2}', user?.username ?? t('登录后'), label, vote ? t(' · 投入 {0} 点', points) : '')}</p>
        <p>{t('回应 {0} 的原文 · 第 {1} 版', target.author.username, target.revision)}</p>
        {text && <blockquote>{text}</blockquote>}
        {vote && <VotePreview stance={stance} action={action} points={points} />}
        {keepReason && <p role="status" className="reader-correction">{t('本次只表态，理由不会发布。文字留作本标签页的回复草稿。')}</p>}
      </div> : <>
        <p className="reader-note">{note}
          {vote && stance?.mine && t('再次表态会追加投入，原有投入不会撤销。')}
          {action === 'recap' && !content && editable && <button type="button" className="reader-quiet reader-insert"
            onClick={insertOutline}>{t('插入小结提纲')}</button>}
        </p>
        <textarea ref={input} aria-label={vote ? t('理由（可选）') : t('正文')} value={content} disabled={!editable}
          rows={action === 'recap' ? 8 : vote ? 2 : 4} maxLength={50000}
          onChange={event => { setDraft({ ...draft, content: event.target.value, omitReason: !!event.target.value.trim() && draft.omitReason }); setFailure(''); }}
          placeholder={vote ? t('可以只表态，也可以写下理由…')
            : action === 'reference' ? t('来源、时间、原始链接和你的说明…') : action === 'recap' ? t('共识、分歧与下一步…') : t('写下你的看法…')} />
        {vote && !!content.trim() && <div className="reader-row">
          <label className="reader-include">
            <input type="checkbox" checked={!draft.omitReason} disabled={!editable}
              onChange={event => setDraft({ ...draft, omitReason: !event.target.checked })} />{t('一并发布理由')}{extra != null && t('（另需 {0} 点）', extra)}
          </label>
          {!keepReason && !invalid && alone != null && <span className="reader-note">{t('只表态需 {0} 点', alone)}</span>}
        </div>}
        {keepReason && <p className="reader-note">{t('只提交表态，理由留作本标签页的回复草稿。以后发回复会另行计费。')}</p>}
        {vote && <label className="reader-amount">{t('{0}投入 ', label)}<input type="text" inputMode="numeric" disabled={!editable} value={draft.points}
          onChange={event => { setCheckingPrice(false); setDraft({ ...draft, points: event.target.value }); }} />{t(' 点')}</label>}
      </>}
      {outlineOnly && <p className="reader-note">{t('请在提纲下写下内容，可以删去用不到的标题。')}</p>}
      {invalid && <p role="alert">{t('投入须为有效正整数')}</p>}
      {ruleNotice}
      <ReaderPrice quote={quote} invalid={invalid} />
      {guest}
      {wait}
      {preview && rules && alone != null && ready && content.trim() && !storageError &&
        <ReasonChoice action={action} points={points} alone={alone} rules={rules} available={quote.available}
          omitted={keepReason} disabled={sending}
          change={omitReason => { setDraft({ ...draft, omitReason }); setFailure(''); setPreviousQuote(undefined); }} />}
      {vote && editable && !storageError && !invalid && !!missing &&
        <Link className="reader-try" to="/discussion?example=1" state={{ fromDraft: true }}>{t('用模拟点数试一试')}</Link>}
      {errors}
      {submit}
    </div>}
  </section>;
}
