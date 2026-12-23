import { translate } from '../../../i18n/messages';
import type {DemoMessage} from '../../../utils/modelBridge';
import {relationDisplayName} from '../../../i18n/relations';
import {groupedReadingInfluence,type ReadingInfluence} from './readingProgress';

export type ReadingInfluenceGroup={key:string;label:string;grouped:boolean;items:ReadingInfluence[]};
const influenceTypeOrder=new Map([
  'selection','correct','agree','disagree',
  'recommend','archive','attention','block','tag',
  'round','round_result','terminate_settlement',
  'reference','reply','annotation','notify','join','classify','summary','arrange','merge',
  'proposal','delegation','code_change','operations','authorize',
].map((type,index)=>[type,index]));
export function readingInfluenceLabel(message:DemoMessage|undefined,type:string|undefined=message?.relationType??message?.kind){
  if(type==='selection')return translate('正文或显示选择变化');
  if(message?.relationPayload?.operationType==='TERMINATE_SETTLEMENT'||type==='terminate_settlement')return translate('结算 · 终止结算');
  if(type==='join'||message?.kind==='join')return translate('被加入');
  if(type==='round')return translate('结算 · 发起结算');
  if(type==='round_result')return translate('结算 · 结算结果');
  if(type==='correct')return message?.relationPayload?.correctionKind==='WIDTH'?translate('显示调整'):translate('更正');
  if(type==='tag')return translate('标注{0}', message?.relationPayload?.label?translate('「{0}」',message.relationPayload.label):'');
  return type&&type!=='normal'?relationDisplayName(type):translate('文本');
}
export function groupReadingInfluences(items:ReadingInfluence[],messages:ReadonlyMap<string,DemoMessage>):ReadingInfluenceGroup[]{
  const groups=new Map<string,ReadingInfluenceGroup>();
  for(const item of items){
    const message=messages.get(item.messageId),grouped=groupedReadingInfluence(item);
    const label=item.type==='reference'&&grouped?translate('被引用'):readingInfluenceLabel(message,item.type);
    const key=JSON.stringify([item.type,label]);
    const group=groups.get(key)??{key,label,grouped,items:[]};group.items.push(item);groups.set(key,group);
  }
  return [...groups.values()].sort((a,b)=>{
    const typeA=a.items[0].type,typeB=b.items[0].type;
    return (influenceTypeOrder.get(typeA)??influenceTypeOrder.size)-(influenceTypeOrder.get(typeB)??influenceTypeOrder.size)
      ||typeA.localeCompare(typeB);
  });
}
