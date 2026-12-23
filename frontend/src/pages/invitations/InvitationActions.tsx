import { systemLabel } from '../../i18n/messages';
import { useTranslation } from '../../i18n/useTranslation';
import { useState, type ReactNode } from 'react';
import { depositRetentionLabel, invitationLimits, type InvitationView, type InvitationVote } from '@gonglun/core';
import { Link } from 'react-router-dom';
import { discussionPath } from '../../utils/discussionRoutes';
import { CostAndSubmit, Person, SignIn } from './Shared';
import { sendAction, type InvitationIntent } from './commands';
import { AnswerEditor, initialResponse, IssueChoices, responseDraft } from './AnswerEditor';
import { publicationMarks } from './fragmentDraft';
import RewardAllocation from './RewardAllocation';

type Action = InvitationIntent['type'] | 'SUPPLEMENT';
const choices: Record<Action, [string, string]> = {
  ANSWER: ['现在回应', '回答将以你的名义公开发表，并关联到这条邀请与原问题。'],
  SUPPLEMENT: ['提交补答', '可一次补答多问。每问只有一次补答机会，提交后仍由独立与会者裁决。'],
  ACCEPT: ['承诺稍后回答', '确认后 72 小时内请提交回应。逾期将公开记录为「承诺逾期」，并退回出资。'],
  DECLINE: ['婉拒', '本人婉拒将公开显示，锁定点数会退回。婉拒不构成失约，也不代表你认可或反对原话。'],
  SUPPORT: ['我也想知道', '每人可加入一次，支持不增加裁决权。报酬未凑齐、对方婉拒或逾期时退回各自出资。'],
  CONFIRM: ['确认支付', '确认后你将不能再提出异议。所有出资人确认后立即支付。'],
  RETURN: ['主动退回', '所有锁定点数会退回各自的出资人，已公开的回应仍然保留。'],
  DISPUTE: ['提出异议', '暂停本笔支付，给对方 24 小时补答。随后有 48 小时由独立与会者对照约定裁决。'],
  REVIEW: ['参与裁决', '按提问时的要求判断是否履约。每个符合条件的账号只能提交一次，请说明判断依据。'],
};

export default function InvitationActions({ row, owner, done, alternative, deciding }: {
  row: InvitationView; owner?: string; done: () => void;
  alternative?: ReactNode; deciding?: boolean;
}) {
  const t = useTranslation();
  const [action, setAction] = useState<Action>();
  const [content, setContent] = useState('');
  const [initial, setInitial] = useState(initialResponse);
  const [extra, setExtra] = useState(initialResponse);
  const separate = action === 'SUPPLEMENT';
  const response = separate ? extra : initial;
  const setResponse = separate ? setExtra : setInitial;
  const [itemNumbers, setItemNumbers] = useState<number[]>([]);
  const [retain, setRetain] = useState(false);
  const [reason, setReason] = useState('');
  const [vote, setVote] = useState<InvitationVote>();
  const [points, setPoints] = useState('0');
  const [busy, setBusy] = useState(false);
  const recipient = row.invitee.id === owner;
  const deposit = row.policy.pricing === 'deposit';
  const dispute = row.settlement === 'disputed';
  const open = !!row.dueAt && Date.parse(row.dueAt) > Date.now();
  const supplement = dispute && row.reviewStartsAt && Date.parse(row.reviewStartsAt) > Date.now();
  const options: Action[] = [];
  const partial = !!row.rewards && row.state === 'answered';
  const pending = row.rewards?.filter(i => i.dueAt && Date.parse(i.dueAt) > Date.now());
  const missing = pending?.filter(i => i.settlement === 'locked');
  const disputed = pending?.filter(i => i.settlement === 'disputed' && !i.supplemented &&
    i.reviewStartsAt && Date.parse(i.reviewStartsAt) > Date.now());
  if (partial) {
    if (recipient && missing?.length) options.push('ANSWER');
    if (recipient && disputed?.length) options.push('SUPPLEMENT');
  } else if (recipient) {
    if (['open', 'promised'].includes(row.state) || supplement && !row.supplement) options.push('ANSWER');
    if (row.state === 'open') options.push('ACCEPT', 'DECLINE');
    if (row.settlement === 'pending' || dispute) options.push('RETURN');
  } else {
    if (['open', 'funding', 'promised'].includes(row.state) && row.myContribution === undefined) options.push('SUPPORT');
    if (row.myContribution && row.settlement === 'pending' && !row.confirmed) {
      if (row.answer?.text) options.push('CONFIRM');
      options.push('DISPUTE');
    }
    if (row.canReview) options.push('REVIEW');
  }
  if (!row.dueAt) return null;
  if (partial ? !pending?.length : !open) return <p className="invite-highlight">{t('期限已到，等待系统处理。稍后刷新即可查看结果。')}</p>;
  if (!owner) return <SignIn>{t('登录后参与')}</SignIn>;
  if (!row.question.text) return <p className="reader-note">{t('原问题暂不可见，暂时无法操作。')}</p>;
  if (partial && (deciding || !options.length)) return alternative ?? null;
  if (!options.length) return <p className="invite-highlight">
    {row.confirmed ? t('你已确认支付，等待其他出资人确认或到期。') :
      row.myVote ? t('你的裁决意见已记录，等待裁决期结束。') :
      row.state === 'funding' ? t('等待凑齐报酬。你可以分享此页，请其他人一起出资。') :
      dispute ? (supplement ? t('补答期结束后开放独立裁决。') : t('正在等待裁决结果。')) :
      row.state === 'promised' ? t('对方已承诺回应，等待提交回答。') : t('你已参与，等待对方回应。')}
  </p>;

  const answering = action === 'ANSWER' || separate;
  const adding = separate || (!partial && dispute);
  const eligible = separate ? disputed : missing;
  const editor = row.rewards ? { ...row, items: row.items?.filter(i => eligible?.some(r => r.number === i.number)) } : row;
  const needsText = answering || action === 'REVIEW' || action === 'DISPUTE';
  const reusing = answering && response.mode === 'published';
  const wantsDeposit = answering && !reusing && !dispute && deposit && retain;
  const draft = responseDraft(editor, response);
  const answer = draft.text.trim() + (wantsDeposit ? depositRetentionLabel + reason.trim() : '');
  const supporting = action === 'SUPPORT' && !deposit;
  const amount = supporting ? Number(points) : 0;
  const max = invitationLimits.maxAmount - row.amount;
  const valid = !supporting || /^\d+$/.test(points) && amount <= max;
  const disabled = !valid || needsText && !(answering ? draft.text : content).trim() || action === 'REVIEW' && !vote ||
    wantsDeposit && !reason.trim() || answering && (answer.length > 30000 || !!row.rewards && !draft.marks.length);
  function label(value: Action) {
    if (value === 'SUPPORT' && action === 'SUPPORT') return valid && amount > 0 ? t('确认出资 {0} 点', amount) : t('确认支持');
    if ((value === 'ANSWER' || value === 'SUPPLEMENT') && reusing)
      return adding ? t('引用这条发言补答') : deposit ? t('引用并退回押金') : t('引用这条发言作答');
    if (value === 'ANSWER' && partial) return t('继续回答');
    if (value === 'ANSWER' && dispute) return t('提交补答');
    if (value === 'ANSWER' && deposit && action === 'ANSWER') return retain ? t('回应并申请保留押金') : t('回应并退回押金');
    return systemLabel(choices[value][0]);
  }
  async function submit(version: number) {
    if (!owner || !action || disabled) return;
    const intent: InvitationIntent = answering ? {
      type: 'ANSWER', content: answer, retain: !!wantsDeposit, marks: publicationMarks(draft, reusing ? 0 : undefined),
      published: reusing ? response.published?.source : undefined,
    } :
      action === 'SUPPORT' ? { type: action, amount, ...(row.rewards && amount > 0 && { expectedAmount: row.amount }) } :
      action === 'REVIEW' ? { type: action, content, vote: vote!, itemNumbers } :
      action === 'DISPUTE' ? { type: action, content, itemNumbers } : { type: action };
    await sendAction(owner, row.id, version, intent);
    done();
  }
  return <fieldset className="invite-stack" disabled={busy}>
    {!row.rewards && row.answer && !row.answer.text && <p className="invite-warning">{t('当前无法核对回答。若结算时仍不可公开查看，系统会退回锁定的出资。')}</p>}
    {!action ? <div className="invite-links">
      {options.map((item, index) => <button type="button" key={item} onClick={() => setAction(item)}
        className={index ? 'invite-secondary' : 'reader-primary'}>{label(item)}</button>)}
      {alternative}
    </div> : <>
      <div className="reader-row">
        <h2>{label(action)}</h2>
        <button type="button" className="reader-quiet" onClick={() => setAction(undefined)}>{t('取消')}</button>
      </div>
      {!reusing && <p>{systemLabel(choices[action][1])}</p>}
      {row.rewards && answering && <p className="reader-note">{t('请明确对应至少一问。{0}', adding ? t('补答不改变裁决期限。') : t('可先提交部分回答。未答部分可在原期限内继续回答，超时自动退回。'))}</p>}
      {action === 'SUPPORT' && <>
        <p className="reader-note">{t('已有 {0} 人参与，受邀人为 ', row.supporters + 1)}<Person person={row.invitee} />{t('。')}
          {deposit ? t('这项邀请只收取发起人的联系押金。') : t('出资后请在对方回答后 48 小时内核对，有异议可以暂停支付。')}</p>
        {!deposit && <label>{t('我出资（点，填 0 表示只支持）')}<input type="number" min={0} max={max} step={1} value={points} onChange={e => setPoints(e.target.value)} />
          {!valid && <small role="alert">{t('请输入 0 到 {0} 的整数。', max)}</small>}
        </label>}
        {row.rewards && valid && amount > 0 && <div className="invite-highlight">
          <RewardAllocation count={row.rewards.length} amount={amount} previous={row.amount} />
          <p className="reader-note">{t('只需核对自己实际出资的问题，确认、异议和退款也按问处理。')}</p>
        </div>}
      </>}
      {action === 'REVIEW' && <div className="invite-tabs" role="group" aria-label={t('裁决意见')}>
        <button type="button" aria-pressed={vote === 'pay'} onClick={() => setVote('pay')}>{t('支付给受邀人')}</button>
        <button type="button" aria-pressed={vote === 'refund'} onClick={() => setVote('refund')}>{t('退回出资人')}</button>
      </div>}
      {answering ? <AnswerEditor row={editor} supplement={adding} input={response} change={setResponse} draft={draft}
        canDispute={!!row.amount && (!deposit || wantsDeposit)} /> : needsText && <>
        <IssueChoices row={row} selected={itemNumbers} change={setItemNumbers} reviewing={action === 'REVIEW'} />
        <label>{action === 'REVIEW' ? t('公开裁决理由') : t('公开异议理由')}
          <textarea value={content} onChange={e => setContent(e.target.value)} rows={5} maxLength={3000}
            placeholder={t('请对照原约定指出具体依据。')} />
        </label>
      </>}
      {reusing && !dispute && deposit && <p className="invite-warning">{t('引用发言时会退回 {0} 点联系押金。要申请保留押金，请新写回应并说明理由。', row.amount)}</p>}
      {answering && !reusing && !dispute && deposit && <>
        <label className="invite-check"><input type="checkbox" checked={retain} onChange={e => setRetain(e.target.checked)} />{t('申请保留 {0} 点联系押金', row.amount)}</label>
        {retain && <label>{t('保留押金的理由（将附在公开回应后）')}<textarea rows={3} value={reason} maxLength={1500} onChange={e => setReason(e.target.value)} /></label>}
      </>}
      {answering && answer.length > 30000 && <p role="alert">{t('合并后的回应超过 30000 字，请缩短。')}</p>}
      {action === 'DISPUTE' && row.answer && <p className="reader-note">{t('这里仅判断本次履约。要反驳具体事实，')}<Link className="invite-link" to={discussionPath(row.answer.reference.messageId)}>{t('到回答下举证')}</Link>{t('。')}</p>}
      <CostAndSubmit key={reusing ? JSON.stringify(response.published?.source ?? 'choose') : action} owner={owner} label={label(action)}
        kind={reusing || !needsText ? 'relation' : answering ? 'reply' : 'reason'}
        lock={valid ? amount : 0} disabled={disabled} busy={busy} setBusy={setBusy} submit={submit} />
    </>}
  </fieldset>;
}
