import { useTranslation } from '../i18n/useTranslation';
import {useEffect,useRef,useState} from 'react';
import {dialogStyles} from './dialogStyles';
import {useToolbarPopover} from '../hooks/useToolbarPopover';

import {normalizeHomeFilter,type HomeFilterMode,type HomeFilterSelection} from '../pages/workbench/model/homeFilter';
export type {HomeFilterMode,HomeFilterSelection} from '../pages/workbench/model/homeFilter';
const scopes=[['all','全部'],['self','自发'],['related','与我相关'],['following','关注']] as const;
const statuses=[['all','全部'],['pending','待阅或有新提醒'],['confirmed','已阅且无新提醒']] as const;
export default function HomeFilterPanel({mode,onChange}:{mode:HomeFilterMode|null;onChange:(mode:HomeFilterMode|null)=>void}) {
  const t = useTranslation();
  const [open,setOpen]=useState(false),ref=useRef<HTMLDivElement>(null),selected=normalizeHomeFilter(mode);
  const popover=useToolbarPopover(open);
  const active=selected.scope!=='all'||selected.status!=='all';
  useEffect(()=>{
    if(!open)return;
    const close=(event:MouseEvent)=>{if(!ref.current?.contains(event.target as Node))setOpen(false);};
    document.addEventListener('mousedown',close);return()=>document.removeEventListener('mousedown',close);
  },[open]);
  const update=(change:Partial<HomeFilterSelection>)=>{
    const next={...selected,...change};onChange(next.scope==='all'&&next.status==='all'?null:next);
  };
  return <div ref={ref} data-home-filter="true" style={{position:'relative',flexShrink:0}}>
    <button type="button" className="workbench-toolbar-action" data-filter-active={active || undefined} aria-expanded={open} onClick={()=>setOpen(value=>!value)}
      title={active?t('主页过滤中'):t('主页：按消息范围和查看状态筛选')}
      style={{padding:'3px 9px',borderRadius:4,border:`1px solid ${active?'var(--line-22d3ee)':'var(--line-666)'}`,background:active?'var(--surface-087f8c)':'var(--surface-333)',color:'var(--ink-fff)',fontSize:12,cursor:'pointer'}}>{t('主页')}</button>
    {open&&<div ref={popover} role="dialog" aria-label={t('主页过滤')} style={{...dialogStyles.panel,position:'absolute',top:'100%',right:0,marginTop:4,width:280,padding:12,zIndex:100,fontSize:12}}>
      <fieldset style={{border:0,padding:0,margin:0}}><legend style={{marginBottom:8,color:'var(--ink-94a3b8)'}}>{t('消息范围')}</legend>
        <div style={{display:'flex',flexWrap:'wrap',gap:10}}>{scopes.map(([value,label])=><label key={value} style={{cursor:'pointer'}}>
          <input type="radio" name="home-scope" checked={selected.scope===value} onChange={()=>update({scope:value})} /> {t(label)}
        </label>)}</div>
      </fieldset>
      <fieldset style={{border:0,padding:0,margin:'14px 0 0'}}><legend style={{marginBottom:8,color:'var(--ink-94a3b8)'}}>{t('查看状态')}</legend>
        <div style={{display:'flex',flexWrap:'wrap',gap:12}}>{statuses.map(([value,label])=><label key={value} style={{cursor:'pointer'}}>
          <input type="radio" name="home-status" checked={selected.status===value} onChange={()=>update({status:value})} /> {t(label)}
        </label>)}</div>
      </fieldset>
      <div style={{marginTop:12,paddingTop:8,borderTop:'1px solid var(--line-334155)',color:'var(--ink-94a3b8)',fontSize:11,lineHeight:1.6}}>{t('待阅包括尚未确认的正文或具体影响。')}<br/>{t('已确认表示当前正文及需确认的影响均已处理。')}{selected.status==='pending'&&<><br/>{t('本轮已阅消息：与待阅消息有关联时置灰，其余隐藏；保持其他消息的位置，重新筛选后整理。')}</>}
      </div>
    </div>}
  </div>;
}
