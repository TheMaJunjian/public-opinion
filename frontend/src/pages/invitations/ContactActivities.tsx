import { systemLabel, translate } from '../../i18n/messages';
import { useTranslation } from '../../i18n/useTranslation';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { contactSections, type ContactActivity, type ContactPage, type ContactPosition, type ContactSection,
  type DiscussionParent, type FeedPreview, type Participant, type PublicStance } from '@gonglun/core';
import { api } from '../../api';
import { discussionDate, discussionLinks, discussionPath, graphPath, invitePath, perspectivePath, participantPath } from '../../utils/discussionRoutes';
import { InvitationCard } from './InvitationList';
import { Loading, Person, SignIn, usePage } from './Shared';
import './contact-activities.css';

type Tab = ContactSection | 'publications';
const sections: [Tab, string][] = [['publications', '公开发言'], ['stances', '公开表态'], ['asked', '发起邀答'], ['responses', '承诺与回应']];
const relationship: [ContactSection, string][] = [['dialogue', '直接往来'], ['comparison', '观点对照'], ['between', '共同邀答'], ['pending', '待处理']];
const descriptions: Record<ContactSection, string> = {
  get stances() { return translate('按时间列出对当前整条原文的最新表态。片段、更正版本和发言时的自动投入不计入。'); },
  get asked() { return translate('由本人发起的公开邀请。问题原文可以来自其他与会者。'); },
  get responses() { return translate('只列出本人已承诺、回应或明确谢绝的邀请。被点名或未作答本身不代表接受或拒绝。'); },
  get dialogue() { return translate('双方直接回复、引用、批注或写明支持与反对理由的公开发言。'); },
  get comparison() { return translate('只对照你们都明确表态过的同一版完整原文。每人取最近一次，点击表态可查看依据。'); },
  get between() { return translate('一方发起或参与出资，另一方受邀回应的公开记录。'); },
  get pending() { return translate('双方之间还在征集出资、等待回应、确认或裁决的邀请。收到邀请不等于承诺回应。'); },
};
const empty: Record<ContactSection, string> = {
  get stances() { return translate('暂无可见的整条原文表态。'); }, get asked() { return translate('还没有可见的发起记录。'); }, get responses() { return translate('暂无可见的承诺或回应。'); },
  get dialogue() { return translate('还没有可见的直接往来。'); }, get comparison() { return translate('暂未找到双方都明确表态的同版原文。'); },
  get between() { return translate('还没有可见的共同邀答。'); }, get pending() { return translate('暂时没有待处理的共同邀答。'); },
};

function Context({ parent }: { parent: DiscussionParent }) {
  return <div className="contact-context reader-note">
    {discussionLinks[parent.relation]} <Person person={parent.message.author} />&#x3000;
    <Link to={discussionPath(parent.message.id)}>{parent.message.excerpt}</Link>
  </div>;
}

function Publications({ page, mine, loggedIn }: { page: ContactPage; mine: boolean; loggedIn: boolean }) {
  const t = useTranslation();
  const { messages, person } = page;
  return <section className="reader-card contact-publications" aria-label={t('公开发言')}>
    {!messages.length && <p className="reader-note">{t('本页暂无可见发言。')}</p>}
    {messages.map(message => <article key={message.id} className="contact-speech">
      <div className="reader-row reader-note">
        <span>{systemLabel(message.kind)} · <time dateTime={message.createdAt}>{discussionDate(message.createdAt)}</time></span>
        <div className="invite-links">
          {loggedIn && <Link to={mine ? graphPath(message.id) : perspectivePath(person.id, message.id)}>
            {mine ? t('查看消息图') : t('以此人视角看图')}</Link>}
          <Link to={invitePath(message.id, mine || !person.policy.accepting ? undefined : person.id)}>{t('请回应 →')}</Link>
        </div>
      </div>
      {message.inReplyTo && <Context parent={message.inReplyTo} />}
      <Link className="contact-excerpt" to={discussionPath(message.id)}>{message.excerpt}</Link>
      {!!message.updates?.length && <div className="contact-replies">
        {message.updates.map(reply => <p key={reply.id} className="reader-note"><Person person={reply.author} />&#x3000;
          {reply.relation && discussionLinks[reply.relation]}&#x3000;<Link to={discussionPath(reply.id)}>{reply.excerpt}</Link>
        </p>)}
      </div>}
    </article>)}
  </section>;
}

function Side({ name, stance, history }: { name: string; stance: PublicStance; history?: string }) {
  const t = useTranslation();
  const label = stance.side === 'pro' ? t('赞同') : t('反对');
  return <Link to={history ?? graphPath(stance.sourceId)} className="contact-side" data-side={stance.side}
    aria-label={name + ' · ' + label + t('，查看表态依据')}>
    <span>{name}</span><strong>{label}</strong>
    <time dateTime={stance.createdAt} className="reader-note">{discussionDate(stance.createdAt)}</time>
  </Link>;
}

function MessageLabel({ message }: { message: FeedPreview }) {
  const t = useTranslation();
  return <span className="reader-note"><Person person={message.author} />{t(' · 第 {0} 版', message.revision)}</span>;
}

function Position({ item, person, loggedIn }: { item: ContactPosition; person: Participant; loggedIn: boolean }) {
  const t = useTranslation();
  const { message, mine } = item;
  return <article className="reader-card contact-position">
    <div className="reader-row">
      <MessageLabel message={message} />
      {mine && <strong className="contact-match">{mine.side === item.person.side ? t('立场相同') : t('立场不同')}</strong>}
    </div>
    <Link className="contact-excerpt" to={discussionPath(message.id)}>{message.excerpt}</Link>
    <div className="contact-sides">
      {mine && <Side name={t('我')} stance={mine} />}
      <Side name={person.username} stance={item.person} history={loggedIn ? undefined : participantPath(message.id, message.revision, person.id, 'history')} />
    </div>
    {loggedIn && <div className="invite-links">
      <Link className="invite-link" to={participantPath(message.id, message.revision, person.id, 'history')}>{t('查看表态记录')}</Link>
      <Link className="invite-link" to={perspectivePath(person.id, message.id)}>{t('以{0}的视角看这条讨论 →', person.username)}</Link>
    </div>}
  </article>;
}

function ActivityRows({ data, person, section, loggedIn }: {
  data: ContactActivity; person: Participant; section: ContactSection; loggedIn: boolean;
}) {
  const t = useTranslation();
  if (!data.items.length) return <p className="reader-card reader-note">{data.nextCursor ? t('这一页暂无可见记录，可以继续向前翻阅。') : empty[section]}</p>;
  if (data.kind === 'positions') return data.items.map(item =>
    <Position key={item.person.sourceId} item={item} person={person} loggedIn={loggedIn} />);
  if (data.kind === 'dialogue') return data.items.map(({ message, inReplyTo }, i) =>
    <article key={message.id + '-' + i} className="reader-card contact-speech">
      <div className="reader-row">
        <MessageLabel message={message} />
        <time className="reader-note" dateTime={message.createdAt}>{discussionDate(message.createdAt)}</time>
      </div>
      <Context parent={inReplyTo} />
      <Link className="contact-excerpt" to={discussionPath(message.id)}>{message.excerpt}</Link>
      <Link className="invite-link" to={perspectivePath(person.id, message.id)}>{t('以{0}的视角看这条讨论 →', person.username)}</Link>
    </article>);
  return data.items.map(row => <InvitationCard key={row.id} row={row} />);
}

function Paged({ first, owner, section }: { first: ContactPage; owner?: string; section: Tab }) {
  const t = useTranslation();
  const [pages, setPages] = useState<string[]>([]);
  const [refreshFirst, setRefreshFirst] = useState(false);
  const person = first.person, cursor = pages.at(-1);
  const page = usePage<ContactPage | ContactActivity>(JSON.stringify([person.id, owner, section, cursor]), signal =>
    section === 'publications' ? cursor || refreshFirst ? api.getContact(person.id, cursor, signal) : Promise.resolve(first)
      : api.getContactActivity(person.id, section, cursor, signal));
  const data = page.data;
  if (!data) return <>
    <Loading {...page} />
    {page.error && pages.length > 0 && <button type="button" className="reader-quiet"
      onClick={() => { setRefreshFirst(true); setPages([]); }}>{t('返回第一页')}</button>}
  </>;
  return <>
    {'messages' in data ? <Publications page={data} mine={owner === person.id} loggedIn={!!owner} /> :
      section !== 'publications' && <ActivityRows data={data} person={person} section={section} loggedIn={!!owner} />}
    {(!!pages.length || data.nextCursor) && <nav className="reader-row" aria-label={t('名片翻页')}>
      {!!pages.length && <button type="button" className="reader-quiet" onClick={() => setPages(pages.slice(0, -1))}>{t('← 上一页')}</button>}
      {data.nextCursor && <button type="button" className="reader-quiet" onClick={() => setPages([...pages, data.nextCursor!])}>
        {section === 'publications' ? t('更早的发言') : t('更早的记录')} →</button>}
    </nav>}
  </>;
}

export function ContactActivities({ first, owner }: { first: ContactPage; owner?: string }) {
  const t = useTranslation();
  const [params] = useSearchParams();
  const mine = owner === first.person.id;
  const current = contactSections.find(key => params.get('section') === key) ?? 'publications';
  const paired = !mine && relationship.some(([key]) => key === current);
  const section = mine && relationship.some(([key]) => key === current) ? 'publications' : current;
  return <>
    <nav aria-label={t('名片栏目')} className="invite-tabs contact-tabs">
      {sections.map(([key, label]) => <Link key={key} to={key === 'publications' ? { search: '' } : '?section=' + key}
        aria-current={section === key ? 'page' : undefined}>{systemLabel(label)}</Link>)}
      {!mine && <Link to="?section=dialogue" aria-current={paired ? 'page' : undefined}>{t('我和此人')}</Link>}
    </nav>
    {paired && !owner ? <div className="reader-card invite-stack">
      <p>{t('登录后可以查看你与此人的公开往来、共同表态和待处理邀请。')}</p>
      <div><SignIn>{t('登录查看')}</SignIn></div>
    </div> : <>
      {paired && <nav className="contact-subnav" aria-label={t('双方关系')}>
        {relationship.map(([key, label]) => <Link key={key} to={'?section=' + key}
          aria-current={section === key ? 'page' : undefined}>{systemLabel(label)}</Link>)}
      </nav>}
      {section !== 'publications' && <p className="reader-note">{descriptions[section]}</p>}
      <Paged key={section} section={section} first={first} owner={owner} />
    </>}
  </>;
}
