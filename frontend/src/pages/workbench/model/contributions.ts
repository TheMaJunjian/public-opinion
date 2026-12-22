import { translate } from '../../../i18n/messages';
import {relationDisplayName} from '../../../i18n/relations';
import {annotationAtReference,oppositeAnnotation,resolveStance,targetInvestmentDimension,type Reference,type Message} from '@gonglun/core';
import type { DemoMessage } from '../../../utils/modelBridge';

export interface ContributionDraft { truth:number|''; value:number|'' }
export type ContributionDrafts=Record<string,ContributionDraft>;
export function annotationActionForTarget(type:string,message:Parameters<typeof annotationAtReference>[0]|undefined,reference:Reference,resolver?:(id:string,revision?:number)=>Message|undefined){
  if(!['AGREE','DISAGREE'].includes(type.toUpperCase())||!message)return;
  let original=annotationAtReference(message,reference);
  if(!original&&resolver){const resolved=resolveStance(reference,type.toUpperCase()==='AGREE'?'pro':'con',resolver),target=resolver(resolved.target.messageId,resolved.target.revision);if(target)original=annotationAtReference(target,resolved.target);}
  return original&&(type.toUpperCase()==='AGREE'?original:oppositeAnnotation(original));
}
export function contributionTypeForTarget(type:string,message:Parameters<typeof annotationAtReference>[0]|undefined,reference:Reference,resolver?:(id:string,revision?:number)=>Message|undefined):string{
  const review=message?.parts?.find(part=>part.type==='relation'&&part.relation==='review');
  if(['AGREE','DISAGREE'].includes(type.toUpperCase())&&review&&!reference.range&&!reference.memberId&&!reference.path?.length&&(!reference.partId||reference.partId===review.id))return 'REVIEW';
  const action=annotationActionForTarget(type,message,reference,resolver);
  return action?(action.relation==='follow'?'ATTENTION':action.relation.toUpperCase()):type.toUpperCase();
}
/** A vote fetched by expanding decorations may only exist in that case's public records. */
export function contributionTypeAtReference(type:string,reference:Reference,messages:ReadonlyMap<string,DemoMessage>,voteModels?:ReadonlyMap<string,DemoMessage>){
  function lookup(id:string,revision?:number){
    const current=messages.get(id);
    const sameVersion=current&&(!revision||current.revision===revision)?current:undefined;
    if(sameVersion?.restricted||sameVersion?.parts?.length)return sameVersion;
    const vote=voteModels?.get(id);
    if(vote&&revision&&vote.revision===revision)return vote;
    return sameVersion??(current?.revision===undefined?current:undefined);
  }
  return contributionTypeForTarget(type,lookup(reference.messageId,reference.revision),reference,(id,revision)=>{
    const record=lookup(id,revision);
    if(record?.parts&&(!revision||record.revision===revision))return record as unknown as Message;
  });
}
export function primaryContributionType(relationType:string|null,secondary?:string):string{
  if(!relationType)return 'TEXT';
  if(relationType==='operations'&&secondary==='review')return 'REVIEW';
  if(relationType==='tag')return ['recommend','archive','read','unread','block','attention'].includes(secondary??'')
    ? secondary==='attention'?'ATTENTION':secondary!.toUpperCase():'TAG';
  return relationType.toUpperCase();
}
export function contributionLabel(type:string):string{
  return type==='TEXT'?translate('文本'):type==='JOIN'?translate('加入'):relationDisplayName(type);
}
export function contributionFor(type:string,drafts:ContributionDrafts|undefined,fallback:ContributionDraft={truth:1,value:0}):ContributionDraft{
  const draft=drafts?.[type],investment=draft??fallback,dimension=targetInvestmentDimension(type);
  if(type==='REVIEW')return {truth:investment.truth,value:0};
  if(dimension==='TRUTH')return {truth:investment.truth,value:0};
  if(dimension==='VALUE')return {truth:0,value:draft?draft.value:investment.value===''||investment.value>0?investment.value:1};
  return investment;
}
