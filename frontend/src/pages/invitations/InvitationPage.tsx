import { useTranslation } from '../../i18n/useTranslation';
import { useEffect, useLayoutEffect, useState } from 'react';
import './invitation-items.css';
import { invitationTask, type InvitationView } from '@gonglun/core';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { invitePath, personPath } from '../../utils/discussionRoutes';
import PublicationNotice from '../discussion/PublicationNotice';
import { Loading, PageHeader, SignIn, usePage } from './Shared';
import { EmptyInvitations, InvitationCard } from './InvitationList';
import InvitationDetail from './InvitationDetail';
import NewInvitation from './NewInvitation';

const boxes = {
  todo: ['待我处理', '目前没有需要你处理的邀答。'],
  received: ['收到的', '还没有收到邀请'], sent: ['发出的', '还没有发出邀请'], promised: ['我已承诺', '没有待完成的承诺'],
  supported: ['我支持的', '还没有加入其他人的邀请'], disputes: ['公开裁决', '暂时没有待裁决的邀答'],
} as const;
type Box = keyof typeof boxes;
function Inbox({ owner, box }: { owner?: string; box: Box }) {
  const t = useTranslation();
  const [cursors, setCursors] = useState<(string | number)[]>([]);
  const cursor = cursors.at(-1);
  const query = usePage<{ items: InvitationView[]; nextCursor?: string | number }>(JSON.stringify([owner, box, cursor]), async signal => {
    if (box === 'todo') return api.getInvitationTasks(typeof cursor === 'string' ? cursor : undefined, signal);
    const page = await api.getInvitations(box, undefined, typeof cursor === 'number' ? cursor : undefined, signal);
    return { items: page.invitations, nextCursor: page.nextCursor };
  });
  const page = query.data;
  useEffect(() => {
    if (box !== 'todo' || !page || !owner) return;
    const refresh = () => { if (!document.hidden) query.reload(); };
    const first = page.items[0] && invitationTask(page.items[0], owner);
    const timer = first && window.setTimeout(refresh, Math.min(2_147_483_647, Math.max(100, Date.parse(first.deadline) - Date.now() + 100)));
    document.addEventListener('visibilitychange', refresh);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [owner, box, page, query.reload]);
  return <>
    <PageHeader title={owner ? t('我的邀答') : t('公开邀答')}>
      {owner && <Link to={personPath(owner)}>{t('名片与联系设置')}</Link>}
      <Link className="reader-primary" to={invitePath()}>{t('＋ 请回应')}</Link>
    </PageHeader>
    <nav className="invite-tabs invite-boxes" aria-label={t('邀答分类')}>
      {(Object.keys(boxes) as Box[]).map(key => <Link to={'/invitations?box=' + key} key={key}
        aria-current={box === key ? 'page' : undefined}>{t(boxes[key][0])}</Link>)}
    </nav>
    {box === 'disputes' && <p className="reader-note">{t('先核对受邀原文、约定和回应。出资与裁决权分开，裁决只决定这笔点数的归属。')}</p>}
    {box === 'todo' && <p className="reader-note">{t('按截止时间从近到远排列。收到邀请可以婉拒，承诺后才需要按时回应。删除或静音通知不会取消约定。')}</p>}
    {!page ? <Loading {...query} /> :
      page.items.length ? page.items.map(row => <InvitationCard key={row.id} row={row}
        task={box === 'todo' && owner ? invitationTask(row, owner)?.action : undefined} />) :
        box === 'todo' ? <p className="reader-card">{page.nextCursor || cursor ? t('这一页没有可见的待处理邀答。') : t(boxes.todo[1])}</p> :
          <EmptyInvitations description={t(boxes[box][1])} />}
    <div className="reader-row">
      {!!cursors.length && <button type="button" className="reader-quiet" onClick={() => setCursors(cursors.slice(0, -1))}>{t('上一页')}</button>}
      {page?.nextCursor && <button type="button" className="reader-quiet" onClick={() => setCursors([...cursors, page.nextCursor!])}>{t('下一页 →')}</button>}
      {query.error && cursor && <button type="button" className="reader-quiet" onClick={() => setCursors([])}>{t('返回第一页')}</button>}
      {page && <button type="button" className="reader-quiet" onClick={query.reload}>{t('刷新进度')}</button>}
    </div>
  </>;
}

export default function InvitationPage() {
  const t = useTranslation();
  const { user, loading } = useAuth();
  const { invitationId } = useParams();
  const [params] = useSearchParams();
  const { key } = useLocation();
  const owner = user?.id;
  const tab = params.get('box') ?? '';
  const box = Object.hasOwn(boxes, tab) ? tab as Box : 'received';
  useLayoutEffect(() => { window.scrollTo(0, 0); }, [key]);
  return <div className="reader invite-page">
    {owner && <PublicationNotice owner={owner} />}
    {!loading && <div className="invite-stack" key={JSON.stringify([key, owner])}>
      {invitationId === 'new' ? <NewInvitation owner={owner} question={params.get('question') || undefined}
        person={params.get('person') || undefined} /> :
        invitationId ? <InvitationDetail owner={owner} id={invitationId} /> :
        owner || box === 'disputes' ? <Inbox owner={owner} box={box} /> :
        <><PageHeader title={t('公开邀答')} /><div className="reader-card invite-stack">
          <p>{t('选择一条公开发言，请指定的与会者回应，或与他人共同出资提问。')}</p>
          <div className="invite-links"><SignIn>{t('登录后查看我的邀答')}</SignIn>
            <Link to="/invitations?box=disputes">{t('查看公开裁决 →')}</Link></div>
        </div></>}
    </div>}
  </div>;
}
