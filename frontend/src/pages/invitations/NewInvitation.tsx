import { useErrorNotice, useTranslation } from '../../i18n/useTranslation';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  invitationLimits, rewardMinimum, type ContactCard, type DiscussionPage, type InvitationRequirement, type InvitationView, type Reference,
} from '@gonglun/core';
import { api } from '../../api';
import { discussionPath, invitationPath, invitePath } from '../../utils/discussionRoutes';
import { ContactTerms, CostAndSubmit, failure, Loading, PageHeader, Person, SignIn, usePage } from './Shared';
import { InvitationCard } from './InvitationList';
import { sendInvitation } from './commands';
import { textareaSelection } from '../../utils/partSelection';
import QuestionEditor from './QuestionEditor';
import RewardAllocation from './RewardAllocation';
import { emptyDraft, inReadingOrder, publicationMarks, trimRange, type Draft } from './fragmentDraft';
import { readInvitationSelection, type InvitationSeed } from '../../utils/invitationSelection';

type Source = DiscussionPage['message'];
function Picker({ selected, choose }: { selected?: ContactCard; choose: (person?: ContactCard) => void }) {
  const t = useTranslation();
  const [query, setQuery] = useState('');
  const [people, setPeople] = useState<ContactCard[]>();
  const [error, setError] = useErrorNotice();
  useEffect(() => {
    if (selected) return;
    const controller = new AbortController();
    setError('');
    setPeople(undefined);
    const timer = setTimeout(() => {
      api.findContacts(query.trim(), controller.signal).then(data => {
        if (!controller.signal.aborted) setPeople(data.people);
      }).catch(cause => { if (!controller.signal.aborted) setError(failure(cause)); });
    }, query ? 220 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, selected]);
  if (selected) return <div className="invite-highlight reader-row">
    <div><Person person={selected} /><p className="reader-note"><ContactTerms policy={selected.policy} /></p></div>
    <button type="button" className="invite-link" onClick={() => { setQuery(''); choose(); }}>{t('换个人')}</button>
  </div>;
  return <div className="invite-stack">
    <label>{t('查找与会者')}<input type="search" placeholder={t('输入昵称或完整账号')} maxLength={100} value={query} onChange={e => setQuery(e.target.value)} />
    </label>
    {error && <p role="alert">{error}</p>}
    {!error && !people && <span className="reader-note" role="status">{t('正在查找…')}</span>}
    {people?.length === 0 && <p className="reader-note">{t('没有匹配的与会者。可以换个昵称，或输入完整账号。')}</p>}
    {!!people?.length && <div className="invite-people">
      {people.map(person => <button type="button" key={person.id} disabled={!person.policy.accepting}
        onClick={() => choose(person)} title={person.id}>
        <span><strong>{person.username}</strong><small> · {person.id.slice(-8)}</small></span>
        <span className="reader-note"><ContactTerms policy={person.policy} /></span>
      </button>)}
    </div>}
  </div>;
}
function Original({ source, range, select }: {
  source: Source; range?: Reference['range']; select?: (range?: Reference['range']) => void;
}) {
  const t = useTranslation();
  const text = useRef<HTMLTextAreaElement>(null);
  const [editing, setEditing] = useState(false);
  const [hint, setHint] = useState(false);
  function useSelection() {
    const selected = textareaSelection(source.content, text.current);
    if (!selected) { setHint(true); return; }
    select?.(selected);
    setEditing(false);
    setHint(false);
  }
  return <section className="reader-card invite-stack">
    <div className="reader-row"><div><Person person={source.author} /> <span className="reader-note">{t('· 第 {0} 版', source.revision)}</span></div>
      <Link to={discussionPath(source.id)} className="invite-link">{t('查看讨论 →')}</Link></div>
    {editing ? <>
      <label>{t('在原文中选中要回应的片段')}<textarea readOnly rows={7} value={source.content} ref={text} />
      </label>
      {hint && <p role="alert">{t('请先选中一段文字。')}</p>}
      <div className="invite-links"><button type="button" className="invite-link" onClick={useSelection}>{t('使用选中片段')}</button>
        <button type="button" className="reader-quiet" onClick={() => setEditing(false)}>{t('取消')}</button></div>
    </> : <>
      <blockquote className="invite-original">{range ? source.content.slice(range.start, range.end) : source.content}</blockquote>
      {select && source.textPartId && <div className="invite-links">
        <button type="button" className="invite-link" onClick={() => setEditing(true)}>{range ? t('重选片段') : t('只引用一段')}</button>
        {range && <button type="button" className="reader-quiet" onClick={() => select()}>{t('改用全文')}</button>}
      </div>}
    </>}
    {source.hasCorrections && <p className="invite-warning">{t('这条发言已有更正记录，请先核对版本。')}</p>}
  </section>;
}

function Form({ owner, source, initial, existing, seed }: {
  owner: string; source?: Source; initial?: ContactCard; existing: InvitationView[]; seed?: InvitationSeed;
}) {
  const t = useTranslation();
  const [range, setRange] = useState<Reference['range']>(seed?.range);
  const [person, setPerson] = useState(initial);
  const [write, setWrite] = useState(!source);
  const [question, setQuestion] = useState(emptyDraft);
  const [original, setOriginal] = useState<Draft>(() => {
    const content = source?.content ?? '', offset = range?.start ?? 0;
    const text = range ? content.slice(offset, range.end) : content;
    const ranges = seed?.items.map(item => trimRange(text, { start: item.start - offset, end: item.end - offset })!) ?? [];
    return { text, marks: inReadingOrder(ranges) };
  });
  const draft = write ? question : original;
  function chooseRange(next?: Reference['range']) {
    setRange(next);
    const content = source?.content ?? '';
    setOriginal({ text: next ? content.slice(next.start, next.end) : content, marks: [],
      ...(original.marks.length && { notice: t('受邀原文范围已更换，请重新标注问题。') }) });
  }
  const [perItem, setPerItem] = useState<boolean>();
  const [reward, setReward] = useState(String(initial?.policy.minimum ?? 0));
  const [requirement, setRequirement] = useState<InvitationRequirement>('answer');
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const policy = person?.policy;
  const deposit = policy?.pricing === 'deposit';
  const amount = Number(reward);
  const validAmount = /^\d+$/.test(reward) && amount <= invitationLimits.maxAmount;
  const duplicate = !write && source && existing.find(r => !r.restricted && r.invitee.id === person?.id && r.question.reference.revision === source.revision);
  const count = draft.marks.length;
  const multiple = !deposit && count > 1;
  const split = multiple && (perItem ?? Math.max(amount, policy?.minimum ?? 0) >= count);
  const minimum = policy ? rewardMinimum(policy, split ? count : 0) : 0;
  const crowdfunding = policy && validAmount && !deposit && amount < minimum;
  const choose = (card?: ContactCard) => {
    setPerson(card);
    setPerItem(undefined);
    setReward(String(card?.policy.minimum ?? 0));
    setRequirement('answer');
  };
  async function submit(version: number) {
    if (!person) return;
    const ref = source ? { messageId: source.id, revision: source.revision, ...(range && { range, partId: source.textPartId }) } : undefined;
    const ranges = publicationMarks(draft, write ? undefined : range?.start ?? 0).map(m => m.range);
    const partId = write ? 'body' : source?.textPartId;
    const id = await sendInvitation(owner, version, person, amount, requirement, ref, write ? question.text : '',
      partId && ranges.length ? { partId, ranges, perItem: split } : undefined);
    navigate(invitationPath(id), { replace: true, state: { published: true } });
  }
  return <fieldset className="invite-stack" disabled={busy}>
    {source && <Original source={source} select={chooseRange} range={range} />}
    <section className="reader-card invite-stack">
      <h2>{t('希望谁来回应？')}</h2>
      <Picker selected={person} choose={choose} />
      {person && person.policy.accepting && <>
        {source && <div className="invite-tabs" role="group" aria-label={t('提问方式')}>
          <button type="button" aria-pressed={!write} onClick={() => setWrite(false)}>{t('直接回应{0}', range ? t('片段') : t('原文'))}</button>
          <button type="button" aria-pressed={write} onClick={() => setWrite(true)}>{t('引用并另写问题')}</button>
        </div>}
        {!duplicate && (write ? <QuestionEditor key="new" draft={question} change={setQuestion} /> :
          source?.textPartId ? <QuestionEditor key="original" readOnly draft={original} change={setOriginal} /> :
            <p className="reader-note">{t('这条原文无法直接划分片段。可选择「引用并另写问题」逐项提问。')}</p>)}
        {duplicate ? <div className="invite-stack">
          <p>{t('这一版已经请过这位与会者，无需再点名。可以查看进度，或加入尚未结束的邀请。')}</p>
          <InvitationCard row={duplicate} compact />
        </div> : <>
          {!deposit && <div className="invite-fields">
            <label>{t('希望得到')}<select value={requirement} onChange={e => setRequirement(e.target.value as InvitationRequirement)}>
              <option value="answer">{t('直接回答问题')}</option><option value="evidence">{t('回答并提交具体依据')}</option>
            </select></label>
            <label>{t('我出资（点）')}<input type="number" min={0} max={invitationLimits.maxAmount} step={1} value={reward}
              onChange={e => setReward(e.target.value)} /></label>
          </div>}
          {!validAmount && <p role="alert">{t('出资应为 0 到 {0} 的整数。', invitationLimits.maxAmount)}</p>}
          {multiple && <div className="invite-highlight invite-split-choice">
            <label className="invite-check"><input type="checkbox" checked={split} onChange={e => setPerItem(e.target.checked)} />{t('逐项结算报酬')}</label>
            {split ? <>
              {validAmount && <RewardAllocation count={count} amount={amount} />}
              <p className="reader-note">{t('每问至少 1 点才会送达。每问单独确认、退回和裁决。未答部分保持锁定，原期限内仍未答就退回。')}</p>
            </> : <p className="reader-note">{t('整笔结算。可以逐项标注回答，确认、异议和裁决会影响整笔报酬。')}</p>}
          </div>}
          <p className="reader-note">{t('{0}对方可以静音提醒，发出邀请不代表对方已读。邀请有效 7 天，承诺后 72 小时内回应。婉拒或逾期时退回锁定点数。', deposit ? t('仅锁定联系押金。回应时默认退回，扣留须说明理由，你可提出异议。') :
            crowdfunding ? t('还差 {0} 点。7 天内凑齐后才会进入对方的邀答列表，未凑齐原路退回。', minimum - amount) :
            t('每人可支持一次。达到报价后，其他人仍可加入出资。'))}{split ? t('每问收到回答后 48 小时无异议则自动支付该问报酬。') :
              amount > 0 && t('收到回答后有 48 小时提出异议，未提出则自动支付。')}</p>
          <CostAndSubmit owner={owner} label={crowdfunding ? t('发起共同出资') : t('发出邀请')} kind={write ? 'reply' : 'relation'}
            extraRelation={!!source && write} lock={validAmount ? amount : 0} lockName={deposit ? t('联系押金') : t('邀答报酬')}
            disabled={!validAmount || write && !question.text.trim()} submit={submit} busy={busy} setBusy={setBusy} />
        </>}
      </>}
    </section>
  </fieldset>;
}

function Existing({ id, first, cursor }: { id: string; first: InvitationView[]; cursor?: number }) {
  const t = useTranslation();
  const [rows, setRows] = useState(first);
  const [next, setNext] = useState(cursor);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useErrorNotice();
  async function more() {
    setLoading(true);
    try {
      const result = await api.getInvitations('question', id, next);
      setRows(previous => [...previous, ...result.invitations]);
      setNext(result.nextCursor);
      setError('');
    } catch (cause) { setError(failure(cause)); }
    finally { setLoading(false); }
  }
  return <section className="reader-card">
    <h2>{t('这条发言的邀请')}</h2>
    {rows.map(row => <InvitationCard key={row.id} row={row} compact />)}
    {error && <p role="alert">{error}</p>}
    {next && <button type="button" className="reader-quiet" onClick={() => void more()} disabled={loading}>{t('查看更多')}</button>}
  </section>;
}

export default function NewInvitation({ owner, question, person }: { owner?: string; question?: string; person?: string }) {
  const t = useTranslation();
  const [params] = useSearchParams();
  const page = usePage(JSON.stringify([owner, question, person]), async signal => {
    const [discussion, existing] = question ? await Promise.all([
      api.getDiscussion(question, undefined, signal), api.getInvitations('question', question, undefined, signal),
    ]) : [];
    const selected = person ?? discussion?.message.author.id;
    let initial: ContactCard | undefined;
    if (selected && owner && owner !== selected && selected !== 'system') {
      try { initial = (await api.getContact(selected, undefined, signal)).person; }
      catch (error) {
        // An unavailable author must not prevent asking another participant.
        if ((error as { status?: number })?.status !== 404) throw error;
      }
    }
    return { source: discussion?.message, existing, initial };
  });
  const { source, existing, initial } = page.data ?? {};
  const seed = source && readInvitationSelection(source, params);
  const list = !!existing?.invitations.length && question && <Existing id={question} first={existing.invitations} cursor={existing.nextCursor} />;
  return <>
    <PageHeader title={t('请回应')} back={question ? discussionPath(question) : '/invitations'} label={question ? t('原讨论') : t('邀答')}>
      {owner && <Link to="/invitations">{t('我的邀答 →')}</Link>}
    </PageHeader>
    {!page.data ? <Loading {...page} /> : <>
      {!seed && list}
      {seed === 'invalid' ? <div className="reader-card invite-stack">
        <p role="alert">{t('原文版本或选段已变化，无法沿用这些标注。请在同一版正文中选择不重叠的片段，最多 {0} 问。', invitationLimits.items)}</p>
        <Link to={invitePath(question, person)} className="invite-link">{t('查看当前原文并重新选择 →')}</Link>
      </div> : owner ? <Form owner={owner} source={source} seed={seed}
        initial={seed && !person && existing?.invitations.some(i => !i.restricted && i.invitee.id === initial?.id) ? undefined : initial}
        existing={existing?.invitations ?? []} /> : <>
        {source && <Original source={source} range={seed?.range} />}
        <div className="reader-card invite-stack">
          <p>{t('你可以邀请作者，也可以邀请尚未参加讨论的与会者。邀请和回应将公开展示。')}</p>
          <div><SignIn>{t('登录后发起邀请')}</SignIn></div>
        </div>
      </>}
      {seed && list}
    </>}
  </>;
}
