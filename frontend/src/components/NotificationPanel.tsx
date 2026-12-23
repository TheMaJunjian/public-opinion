import { contextualLabel, getLocale, systemLabel } from '../i18n/messages';
import { useErrorNotice, useTranslation } from '../i18n/useTranslation';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import type {NotificationFilter,NotificationItem,NotificationPage} from '@gonglun/core';
import { getNotifications, markNotificationsSeen, muteNotifications, deleteNotifications } from '../api/client';
import { groupNotifications, notificationAction, notificationPath, notificationTypeLabel, refreshNotifications, revealCurrentReply, type ReplyNotice } from '../data/notifications';
import { Z_INDEX } from '../constants/zIndex';
import MessageReferenceControl from './MessageReferenceControl';
import { discussionPath } from '../utils/discussionRoutes';

const categories: Array<[NotificationFilter,string]> = [['all','全部'],['direct','与我相关'],['following','关注动态'],['review','审核'],['financial','资金与委托']];
const timestamp = (value:string) => new Date(value).toLocaleString(getLocale(),{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
const delta = (value:number) => `${value>0?'+':''}${value}`;

export default function NotificationPanel({revision,onClose,owner}:{revision:number;onClose:()=>void;owner?:string}) {
  const t = useTranslation();
  const navigate = useNavigate(), location = useLocation();
  const [category,setCategory] = useState<NotificationFilter>('all');
  const [unread,setUnread] = useState(false);
  const queryKey=JSON.stringify([category,unread]);
  const requestedKey=useRef(queryKey);requestedKey.current=queryKey;
  const [loaded,setLoaded] = useState<{key:string;page:NotificationPage}|null>(null);
  const page=loaded?.page??null,currentPage=loaded?.key===queryKey;
  const [loading,setLoading] = useState(true), [busy,setBusy] = useState(false), [error, setError] = useErrorNotice();
  const [showLoading,setShowLoading]=useState(false);
  const [refresh,setRefresh] = useState(0);
  const [expandedTypes,setExpandedTypes] = useState<Record<string,boolean>>({});
  const groupId = useId();
  const panel = useRef<HTMLElement>(null);
  const generation = useRef(0), alive = useRef(true);
  const closeRef = useRef(onClose); closeRef.current=onClose;
  useEffect(() => {
    alive.current=true;
    const previous = document.activeElement as HTMLElement|null;
    panel.current?.querySelector<HTMLButtonElement>('[data-notification-close]')?.focus({preventScroll:true});
    const keydown = (event:KeyboardEvent) => {
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeRef.current();}
      if(event.key==='Tab'){
        const elements = [...panel.current!.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),summary,[tabindex="0"]')];
        const first=elements[0],last=elements.at(-1);
        if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
        else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
      }
    };
    document.addEventListener('keydown',keydown,true);
    return () => { alive.current=false;generation.current++;document.removeEventListener('keydown',keydown,true);previous?.focus({preventScroll:true}); };
  },[]);
  useEffect(() => {
    const abort = new AbortController(), current=++generation.current;
    setLoading(true); setError('');
    getNotifications({category,unread},abort.signal).then(result=>{
      if(!abort.signal.aborted&&current===generation.current&&requestedKey.current===queryKey)setLoaded({key:queryKey,page:result});
    })
      .catch(cause=>{if(!abort.signal.aborted&&current===generation.current&&requestedKey.current===queryKey)setError(cause instanceof Error ? cause : '通知加载失败');})
      .finally(()=>{if(!abort.signal.aborted&&current===generation.current&&requestedKey.current===queryKey)setLoading(false);});
    return () => abort.abort();
  },[category,unread,queryKey,revision,refresh]);
  useEffect(()=>{
    setShowLoading(false);
    if(!loading)return;
    const timer=setTimeout(()=>setShowLoading(true),180);
    return()=>clearTimeout(timer);
  },[loading,queryKey]);
  const more = async () => {
    if(!currentPage||!page?.nextCursor||loading)return;
    const current=generation.current;
    setLoading(true);setError('');
    try {
      const next=await getNotifications({category,unread,through:page.through,cursor:page.nextCursor});
      if(current===generation.current&&requestedKey.current===queryKey)setLoaded(previous=>previous?.key===queryKey
        ?{key:queryKey,page:{...next,items:[...previous.page.items,...next.items]}}:previous);
    } catch(cause){if(current===generation.current&&requestedKey.current===queryKey)setError(cause instanceof Error ? cause : '加载失败');}
    finally{if(current===generation.current&&requestedKey.current===queryKey)setLoading(false);}
  };
  const mutate = useCallback(async (operation:()=>Promise<unknown>)=>{
    setBusy(true);setError('');
    try{await operation();refreshNotifications();if(alive.current)setRefresh(value=>value+1);}
    catch(cause){if(alive.current)setError(cause instanceof Error ? cause : '保存失败，请重试');}
    finally{if(alive.current)setBusy(false);}
  },[]);
  const reader = location.pathname === '/' || location.pathname === '/discussion';
  const open = (item: NotificationItem) => {
    if (!currentPage) return;
    navigate(notificationPath(item, location.pathname, location.search), {
      state: { notificationEntry: { id: item.id, reader, seen: !!item.seenAt,
        ...(item.invitationId && { owner, invitationId: item.invitationId }) } },
    });
    onClose();
  };
  function read(item: NotificationItem) {
    if (!currentPage || !owner || !item.discussionReply) return;
    const readerNotice: ReplyNotice | undefined = item.seenAt ? undefined : {
      owner, id: item.id, relation: item.sourceId, relationRevision: item.sourceRevision,
      target: item.targetId, reply: item.discussionReply, visit: performance.timeOrigin,
    };
    const same = location.pathname === '/discussion' && new URLSearchParams(location.search).get('msg') === item.discussionReply.id;
    if (!same || !revealCurrentReply(location.key, readerNotice)) {
      const origin = same ? location.state : { fromFeed: location.pathname === '/', fromDiscussion: location.pathname === '/discussion' };
      navigate(discussionPath(item.discussionReply.id), { replace: same, state: { ...origin, readerNotice } });
    }
    onClose();
  }
  const renderCategory=(key:NotificationFilter,label:string)=>{
    const unseen=key==='all'?0:page?.unseenByCategory?.[key]??0;
    return <button key={key} type="button" aria-label={label} aria-pressed={category===key} onClick={()=>setCategory(key)}>{label}
      {!!unseen&&<span>{t(' · {0} 未查看', unseen)}</span>}
    </button>;
  };
  const renderItem = (item:NotificationItem) => {
    const reply = reader && owner && !item.invitationId && item.discussionReply && item.excerpt &&
      (item.category === 'direct' || item.category === 'following') && !item.reviewTarget && !item.roundId;
    return <article key={item.id} className={`notification-item${item.seenAt?'':' is-unseen'}`} data-notification-id={item.id}>
      <button type="button" className="notification-open" disabled={!currentPage} onClick={()=>reply ? read(item) : open(item)}>
        <span className="notification-item-title">{!item.seenAt&&<span className="notification-dot" aria-label={t('未查看')}/>}{item.actorId==='system'?systemLabel(item.actorName):item.actorName} · {notificationAction(item)}</span>
        {(item.category!=='review'||item.excerpt)&&<span className="notification-excerpt" title={item.excerpt}>{item.excerpt||t('查看消息详情')}</span>}
        {item.category!=='review'&&item.targetExcerpt&&item.targetExcerpt!==item.excerpt&&<span className="notification-target" title={item.targetExcerpt}>{t('关联：{0}', item.targetExcerpt)}</span>}
        {item.availableDelta!==undefined&&<span className="notification-money">{t('可用 {0} 点{1}', delta(item.availableDelta), item.lockedDelta?t(' · 锁定 {0} 点', delta(item.lockedDelta)):'')}</span>}
        {reply && <span className="notification-read-reply">{t('阅读回应 ')}<span aria-hidden="true">→</span></span>}
        {item.invitationId && <span className="notification-read-reply">{t('查看邀答 ')}<span aria-hidden="true">→</span></span>}
      </button>
      {item.category==='review'&&<div className="notification-reference">
        <MessageReferenceControl messageId={item.reviewTarget?.messageId??item.targetId} type={item.targetMessageType ? contextualLabel('relation', item.targetMessageType) : t('消息')}
          summary={item.targetExcerpt} initialView="summary" wholeMessage={false} disabled={!currentPage} onNavigate={()=>open(item)}/>
      </div>}
      <div className="notification-item-footer">
        <span className="notification-meta" title={item.reasons.map(systemLabel).join(' · ')}>{timestamp(item.createdAt)} · {item.reasons.map(systemLabel).join(' · ')}</span>
        <div className="notification-actions">
          {reply && <button type="button" disabled={!currentPage} onClick={() => open(item)}>{t('工作台定位')}</button>}
          {!item.seenAt&&<button disabled={busy||!currentPage} onClick={()=>void mutate(()=>markNotificationsSeen({through:page!.through,ids:[item.id]}))}>{t('标为已查看')}</button>}
          {item.category!=='financial'&&item.kind!=='review-financial'&&<button disabled={busy||!currentPage} onClick={()=>void mutate(()=>muteNotifications(item.targetId,!item.muted))}>{item.muted?t('恢复此讨论通知'):t('静音此讨论')}</button>}
          <button disabled={busy||!currentPage} title={t('只删除这条通知，保留原消息')} onClick={()=>void mutate(()=>deleteNotifications({through:page!.through,ids:[item.id]}))}>{t('删除通知')}</button>
        </div>
      </div>
    </article>;
  };
  return createPortal(<div className="notification-backdrop" style={{zIndex:Z_INDEX.modal}} onClick={event=>{if(event.target===event.currentTarget)onClose();}}>
    <section ref={panel} className="notification-panel" role="dialog" aria-modal="true" aria-labelledby="notification-title">
      <header><div><h2 id="notification-title">{t('消息通知')}</h2><p>{page?t('{0} 条未查看', page.unseenCount):t('正在同步通知')}</p></div>
        <button type="button" data-notification-close data-shortcut-cancel="true" aria-label={t('关闭通知')} onClick={onClose}>✕</button></header>
      <nav aria-label={t('通知分类')}>{categories.map(([key,label])=>renderCategory(key,systemLabel(label)))}</nav>
      <div className="notification-toolbar"><label><input type="checkbox" checked={unread} onChange={event=>setUnread(event.target.checked)}/>{t(' 仅未查看')}</label>
        <button disabled={busy||loading||!currentPage||!page?.items.length} onClick={()=>void mutate(()=>markNotificationsSeen({through:page!.through,category}))}>{t('全部标为已查看')}</button>
        <button disabled={busy||loading||!currentPage||!page?.items.length||unread} onClick={()=>void mutate(()=>deleteNotifications({through:page!.through,category,seenOnly:true}))}>{t('清除已查看')}</button></div>
      <div className="notification-loading" role="status">{loading&&showLoading?t('正在加载通知…'):''}</div>
      {error&&<div className="notification-error" role="alert">{error} <button onClick={()=>setRefresh(value=>value+1)}>{t('重试')}</button></div>}
      <div className="notification-list" aria-busy={loading||!currentPage&&!error} data-switching={!currentPage&&!error?'true':undefined}>
        {page&&(!error||currentPage)&&groupNotifications(page.items).map(group=>{
          const kind=group[0].kind,label=notificationTypeLabel(kind),expanded=expandedTypes[kind]??group.length===1;
          const unseen=group.filter(item=>!item.seenAt).length;
          return <section className="notification-group" key={`${loaded!.key}:${kind}`} data-notification-kind={kind} aria-label={t('{0}通知', label)}>
            <button type="button" className="notification-group-toggle" disabled={!currentPage} aria-expanded={expanded} aria-controls={`${groupId}-${kind}`}
              onClick={()=>setExpandedTypes(previous=>({...previous,[kind]:!expanded}))}>
              <span><span aria-hidden="true">{expanded?'▾':'▸'}</span>{t(' {0} · {1} 条', label, group.length)}</span>
              <small>{unseen?t('{0} 条未查看', unseen):t('全部已查看')}</small>
            </button>
            {expanded&&<div id={`${groupId}-${kind}`} className="notification-group-items">{group.map(renderItem)}</div>}
          </section>;
        })}
        {!loading&&!error&&currentPage&&!page?.items.length&&<div className="notification-empty">{unread?t('暂时没有未查看的通知'):t('暂时没有通知')}<p>{t('相关讨论有新进展时，会显示在这里。')}</p></div>}
        {page?.nextCursor&&<button className="notification-more" disabled={loading||!currentPage} onClick={()=>void more()}>{t('加载更多')}</button>}
      </div>
      <footer>{t('通知的查看状态、正文已阅与影响确认分别保存。')}</footer>
    </section>
  </div>,document.body);
}
