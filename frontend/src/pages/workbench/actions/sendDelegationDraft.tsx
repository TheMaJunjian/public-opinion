import { delegationFields } from '../model/delegationFields';
import { translate } from '../../../i18n/messages';
import { sendErrorMessage } from './sendErrors';
import type {
  UnitSelection
} from "../../../utils/modelBridge";
import { unitSelectionToTargetRef } from "../../../utils/modelBridge";
import { buildRelationPayload } from '../model/relationComposition';
import type { DraftSendDependencies } from "./sendDraftTypes";

export async function sendDelegationDraft(dependencies: Pick<DraftSendDependencies, "newMessageContent" | "secondaryRelationType" | "msgMap" | "relations" | "setSendError" | "createRel" | "scopeMessageId" | "registerCreatedRelationInCurrentClassify" | "setRelations" | "setNewMessageContent" | "setRelationType" | "setSecondaryRelationType">, { effectiveTargets }: { effectiveTargets: UnitSelection[]; }): Promise<void> {
  const { newMessageContent, secondaryRelationType, msgMap, relations, setSendError, createRel, scopeMessageId, registerCreatedRelationInCurrentClassify, setRelations, setNewMessageContent, setRelationType, setSecondaryRelationType } = dependencies;
  const content = newMessageContent.trim();
  const isFulfill = secondaryRelationType === 'fulfill';
  const targetRelation = isFulfill && effectiveTargets.length === 1 && msgMap.get(effectiveTargets[0].messageId)?.kind === 'relation'
    ? relations.find(rel => rel.id === effectiveTargets[0].messageId)
    : undefined;
  const isCreateDelegation = targetRelation?.payload?.delegationKind === 'CREATE';
  const { description, validReward, amount, ratio } = delegationFields(content, isFulfill);
  if (!content || !description || !validReward || (isFulfill && (effectiveTargets.length !== 1 || !targetRelation || targetRelation.relationType.toUpperCase() !== 'DELEGATION' || !isCreateDelegation))) {
    setSendError(isFulfill
      ? translate('完成委托格式：完成说明=...，并且必须选中一条创建委托消息')
      : translate('创建委托格式：报酬数量=100；委托内容=...（报酬数量必须放在第一行）'));
    return;
  }
  try {
    const backendRel = await createRel(scopeMessageId!, {
      relationType: 'DELEGATION',
      sourceMessageId: null,
      targetRefs: isFulfill && targetRelation
        ? [unitSelectionToTargetRef({ messageId: targetRelation!.id, selection: { kind: 'whole' } }, msgMap)]
        : [],
      payload: buildRelationPayload({
        relationType: 'DELEGATION', content,
        delegationKind: isFulfill ? 'FULFILL' : 'CREATE',
        rewardAmount: isFulfill ? undefined : amount, rewardRatio: isFulfill ? undefined : ratio,
      }),
    });
    await registerCreatedRelationInCurrentClassify(backendRel);
    setRelations(prev => [...prev, backendRel]);
    setNewMessageContent(''); setRelationType(null); setSecondaryRelationType('none');
  } catch (e) { setSendError(translate('{0}失败：{1}', isFulfill ? translate('建立完成委托') : translate('建立委托'), sendErrorMessage(e))); }
  return;
}
