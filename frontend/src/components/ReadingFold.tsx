import {createContext,useContext,useMemo,useState,type MouseEvent} from 'react';
import {useTranslation} from '../i18n/useTranslation';
import type {DemoMessage} from '../utils/modelBridge';

type Mode='preview'|'compact'|'read';
type Stored=Map<string,Mode>;
function restore(key:string):Stored {
  try {
    const rows:unknown=JSON.parse(localStorage.getItem(key)??'[]');
    if(Array.isArray(rows))return new Map(rows.filter(row=>Array.isArray(row)&&typeof row[0]==='string'&&['read','compact','preview'].includes(row[1])));
  }catch{/* Private browsing may disable storage. */}
  return new Map();
}
export function useReadingFolds(scope:string,status:Map<string,'READ'|'UNREAD'>,messages:DemoMessage[]){
  const key='gonglun.fold.1:'+scope;
  const [state,set]=useState(()=>({key,rows:restore(key)}));
  const rows=useMemo(()=>state.key===key?state.rows:restore(key),[key,state]);
  const ids=useMemo(()=>messages.filter(m=>m.kind==='normal').map(m=>m.id),[messages]);
  function change(update:(next:Stored)=>void){
    const next=new Map(rows);
    update(next);
    try{localStorage.setItem(key,JSON.stringify([...next]))}catch{/* Keep this session usable. */}
    set({key,rows:next});
  }
  function reveal(id:string){
    if(rows.has(id)&&rows.get(id)!=='read')change(next=>next.set(id,'read'));
  }
  return {rows,change,reveal,ids,status};
}
export const ReadingFolds=createContext<ReturnType<typeof useReadingFolds>|null>(null);
export function FoldButton({message:m}:{message:DemoMessage}){
  const t=useTranslation(),fold=useContext(ReadingFolds);
  if(!fold||m.kind!=='normal'||m.restricted)return null;
  const mode=fold.rows.get(m.id),open=!mode||mode==='read';
  const label=open?t('收起正文'):t('展开正文');
  const stop=(e:MouseEvent)=>e.stopPropagation();
  return <span data-gesture-disabled="true" style={{display:'inline-flex',gap:2}} onMouseDown={stop} onMouseUp={stop} onDoubleClick={stop} onClick={stop} onKeyDown={e=>e.stopPropagation()}>
    <button type="button" aria-expanded={open} title={label} aria-label={label} style={buttonStyle}
      onClick={()=>fold.change(next=>next.set(m.id,open?'preview':'read'))}>{open?'−':'+'}</button>
    {!open&&<button type="button" style={buttonStyle} title={mode==='preview'?t('仅显示标题'):t('显示首行')} aria-label={mode==='preview'?t('仅显示标题'):t('显示首行')}
      onClick={()=>fold.change(next=>next.set(m.id,mode==='preview'?'compact':'preview'))}>{mode==='preview'?'⋯':'≡'}</button>}
  </span>;
}
const buttonStyle={padding:'0 3px',minWidth:20,minHeight:20,border:'1px solid currentColor',color:'inherit',background:'transparent',borderRadius:4,cursor:'pointer',lineHeight:1};
export function FoldActions(){
  const t=useTranslation(),fold=useContext(ReadingFolds);
  if(!fold)return null;
  const {rows,status,ids,change}=fold;
  const read=ids.filter(id=>(status.get(id)==='READ'||(!status.has(id)&&rows.get(id)==='read'))&&!['preview','compact'].includes(rows.get(id)??''));
  const folded=ids.filter(id=>rows.get(id)==='preview'||rows.get(id)==='compact');
  return <>
    {!!read.length&&<button type="button" className="workbench-jump-button" onClick={()=>change(next=>read.forEach(id=>next.set(id,'preview')))}>{t('收起已读')}</button>}
    {!!folded.length&&<button type="button" className="workbench-jump-button" onClick={()=>change(next=>folded.forEach(id=>next.set(id,'read')))}>{t('全部展开')}</button>}
  </>;
}
