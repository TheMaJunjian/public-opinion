import { useErrorNotice, useTranslation } from '../i18n/useTranslation';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { contactWaivers, invitationLimits, type ContactCard, type ContactPolicy } from '@gonglun/core';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { invitePath, personPath, perspectivePath } from '../utils/discussionRoutes';
import { CopyPublicLink } from './discussion/DiscussionShare';
import { ContactTerms, failure, Loading, PageHeader, usePage } from './invitations/Shared';
import { ContactActivities } from './invitations/ContactActivities';

function ContactSettings({ person, saved }: { person: ContactCard; saved: () => void }) {
  const t = useTranslation();
  const [policy, setPolicy] = useState(person.policy);
  const [amount, setAmount] = useState(String(person.policy.minimum));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useErrorNotice();
  const deposit = policy.pricing === 'deposit';
  const invalid = !/^\d+$/.test(amount) || Number(amount) > invitationLimits.maxAmount || deposit && !Number(amount);
  const update = (value: Partial<ContactPolicy>) => setPolicy(previous => ({ ...previous, ...value }));
  async function save() {
    if (busy || invalid) return;
    setBusy(true);
    try {
      await api.saveContactPolicy({ ...policy, minimum: Number(amount) });
      saved();
    } catch (cause) { setError(failure(cause)); }
    finally { setBusy(false); }
  }
  return <details className="invite-settings">
    <summary>{t('编辑联系设置')}</summary>
    <fieldset disabled={busy} className="invite-stack">
      <label className="invite-check"><input type="checkbox" checked={policy.accepting}
        onChange={e => update({ accepting: e.target.checked })} />{t('允许其他与会者邀请我公开回应')}</label>
      <div className="invite-fields">
        <label>{t('联系规则')}<select value={policy.pricing} onChange={e => update({ pricing: e.target.value as ContactPolicy['pricing'] })}>
          <option value="reward">{t('邀答报酬')}</option><option value="deposit">{t('联系押金')}</option>
        </select></label>
        <label>{t('{0}（点）', deposit ? t('固定押金') : t('最低报酬'))}<input type="number" min={deposit ? 1 : 0} max={invitationLimits.maxAmount} step="1" value={amount}
            onChange={e => setAmount(e.target.value)} /></label>
      </div>
      {deposit && <label>{t('符合以下情况应退回押金')}<select value={policy.waiver} onChange={e => update({ waiver: e.target.value as ContactPolicy['waiver'] })}>
          {Object.entries(contactWaivers).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
        </select></label>}
      <p className="reader-note">{t('{0}设置仅影响新邀请。普通公开讨论仍适用原规则。', deposit ? t('回应时默认退款。如要保留押金，需公开说明理由，出资人可申请裁决。') :
        t('设为 0 可直接邀请。设定最低报酬后，大家可以共同出资，凑齐才提醒你。'))}</p>
      {invalid && <p role="alert">{t('请输入 {0} 到 {1} 的整数。', deposit ? 1 : 0, invitationLimits.maxAmount)}</p>}
      {error && <p role="alert">{error}</p>}
      <div><button type="button" className="reader-primary" onClick={() => void save()} disabled={busy || invalid}>
        {busy ? t('正在保存…') : t('保存设置')}</button></div>
    </fieldset>
  </details>;
}

function Profile({ id, owner }: { id: string; owner?: string }) {
  const t = useTranslation();
  const [feedback, setFeedback] = useErrorNotice();
  const [busy, setBusy] = useState(false);
  const page = usePage(JSON.stringify([id, owner]), signal => api.getContact(id, undefined, signal));
  const mine = owner === id;
  if (!page.data) return <Loading {...page} />;
  const { person } = page.data;
  const graph = perspectivePath(id);
  async function block() {
    setBusy(true);
    try {
      const saved = await api.blockContact(id, !person.blocked);
      setFeedback(saved.blocked ? '已拒收此人的新邀请，仍可查看公开讨论。' : '已恢复接收此人的邀请。');
      page.reload();
    } catch (error) { setFeedback(failure(error)); }
    finally { setBusy(false); }
  }
  return <>
    <PageHeader title={mine ? t('我的名片') : t('与会者名片')}>
      <CopyPublicLink path={personPath(id)} label={t('复制名片链接')} />
      {owner && <Link to="/invitations">{t('我的邀答 →')}</Link>}
    </PageHeader>
    <section className="reader-card invite-stack contact-card">
      <div className="reader-row contact-identity">
        <div className="invite-profile">
          <div className="invite-avatar" aria-hidden="true">{Array.from(person.username)[0]}</div>
          <div><h2><bdi>{person.username}</bdi></h2><p className="reader-note">{t('账号 ')}<bdi>{person.id}</bdi></p></div>
        </div>
        <Link to={owner ? graph : '/login'} state={!owner ? { returnTo: graph } : undefined} className="reader-primary">
          {!owner && t('登录后')}{t('以{0}的视角阅览 →', mine ? t('我') : t('此人'))}</Link>
      </div>
      <p className="reader-note contact-reading-hint">{t('按{0}的公开表态显示更正、分类和归并。未表态处沿用公共推荐。', mine ? t('你') : t('此人'))}</p>
      <div className="invite-highlight contact-policy">
        <div><strong>{t('公开联系')}</strong> <ContactTerms policy={person.policy} /></div>
        <p className="reader-note">{t('问题、邀请和回应都会公开，请勿填写私人联系方式。')}</p>
      </div>
      {mine ? <ContactSettings person={person} saved={() => { setFeedback('联系设置已保存。'); page.reload(); }} /> :
        <div className="reader-row">
          {person.policy.accepting && <Link to={invitePath(undefined, id)} className="reader-primary">{t('向这位与会者提问')}</Link>}
          {owner && <button className="reader-quiet" type="button" disabled={busy} onClick={() => void block()}>
            {person.blocked ? t('恢复接收此人的邀请') : t('拒收此人的邀请')}</button>}
        </div>}
      {feedback && <p role="status" className="reader-note">{feedback}</p>}
    </section>
    <ContactActivities first={page.data} owner={owner} />
  </>;
}

export default function UserPage() {
  const { userId } = useParams(), { user, loading } = useAuth();
  return <div className="reader invite-page contact-page">{!loading && userId &&
    <Profile key={JSON.stringify([userId, user?.id])} id={userId} owner={user?.id} />}</div>;
}
