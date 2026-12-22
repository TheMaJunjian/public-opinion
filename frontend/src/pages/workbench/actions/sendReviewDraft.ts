import { translate } from '../../../i18n/messages';
import {api} from '../../../api';
import {isWholeMessageSelection} from '../../../utils/messageElementSelection';
import {clearBrowserSelection} from '../../../utils/graphTextSelection';
import type {DraftSendDependencies} from './sendDraftTypes';
import type {UnitSelection} from '../../../utils/modelBridge';

/** The server commits the vote and any independent reason in the same transaction. */
export async function sendReviewDraft(deps:DraftSendDependencies,targets:UnitSelection[]){
  if(deps.sourceUnits.length||targets.length!==1||!isWholeMessageSelection(targets[0]!,targets[0]!.messageId))throw new Error(translate('审核需要一条完整目标消息，不能有来源消息'));
  if(deps.subType!=='pass'&&deps.subType!=='reject')throw new Error(translate('请选择审核通过或不通过'));
  const target=targets[0]!,detail=deps.local ? { canReview: true, summary: {
    messageId: target.messageId, revision: deps.msgMap.get(target.messageId)?.revision ?? 1, caseId: `local-review:${target.messageId}`, round: 1,
  } } : await api.getReview(target.messageId,undefined,target.reference?.revision);
  if(!detail.canReview)throw new Error(translate('当前无法提交审核，请打开消息的审核面板查看状态'));
  const record=await deps.createRel(deps.scopeMessageId,{
    relationType:'REVIEW',sourceMessageId:null,
    targetRefs:[{kind:'message',messageId:detail.summary.messageId,reference:{messageId:detail.summary.messageId,revision:detail.summary.revision}}],
    payload:{caseId:detail.summary.caseId,reviewRound:detail.summary.round,verdict:deps.subType,content:deps.newMessageContent.trim()},
  });
  await deps.appendCreatedRelation(record);
  window.dispatchEvent(new CustomEvent('review-refresh',{detail:{messageId:target.messageId}}));
  deps.setDraftUnits([]);deps.setSourceUnits([]);deps.setTargetUnits([]);deps.setActiveTextSelectId(null);clearBrowserSelection();
  deps.setNewMessageContent('');deps.setRelationType(null);deps.setSecondaryRelationType('none');deps.setSubType('');
}
