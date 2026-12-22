import { translate } from '../../../i18n/messages';
import type { Relation, TargetRef } from "../../../types";
import { relationDisplayName } from '../../../i18n/relations';
import type {
  DemoMessage,
  RelationType,
  UnitSelection
} from "../../../utils/modelBridge";

interface DeriveSingleButtonLabelInput {
  relationType: RelationType | null;
  newMessageContent: string;
  draftUnits: UnitSelection[];
  isClassifyType: boolean;
  sourceUnits: UnitSelection[];
  relations: Relation[];
  getClassifyTargetRefs: (units: UnitSelection[]) => TargetRef[];
  targetUnits: UnitSelection[];
  joinOnlyAction: boolean;
  hasTargetsAvailable: boolean;
  isSummaryType: boolean;
  isMergeType: boolean;
  hasCorrectionRelationTarget: boolean;
  hasInvalidCorrectTarget: boolean;
  hasTextContent: boolean;
  isNotifyType: boolean;
  hasAttentionNotifyTarget: boolean;
  notifyRecipientLabel?: string;
  isGovernanceOrOpsType: boolean;
  secondaryRelationType: string;
  msgMap: Map<string, DemoMessage>;
  isAgreeDisagreeType: boolean;
  isArrangeType: boolean;
  isTagWithInlineBadge: boolean;
  subType: string;
  subTypeCustomLabel?:string;
  isTagWithQuickAnnotate: boolean;
}

export function deriveSingleButtonLabel(input: DeriveSingleButtonLabelInput): string {
  const { relationType, newMessageContent, draftUnits, isClassifyType, sourceUnits, relations, getClassifyTargetRefs, targetUnits, joinOnlyAction, hasTargetsAvailable, isSummaryType, isMergeType, hasCorrectionRelationTarget, hasInvalidCorrectTarget, hasTextContent, isNotifyType, hasAttentionNotifyTarget, isGovernanceOrOpsType, secondaryRelationType, msgMap, isAgreeDisagreeType, isArrangeType, isTagWithInlineBadge, subType, isTagWithQuickAnnotate } = input;
  if (relationType === null) {
    if (newMessageContent.trim().length === 0) return translate('请输入消息内容后发送');
    return translate('仅发送这条消息（未选择关系类型）');
  }
  const typeName = relationDisplayName(relationType);
  const usingDraft = draftUnits.length > 0;
  if(relationType==='operations'&&secondaryRelationType==='review')return !['pass','reject'].includes(subType)?translate('请选择审核通过或不通过'):translate('发送审核{0}判断（依赖所选目标消息）', subType==='pass'?translate('通过'):translate('不通过'));
  if (joinOnlyAction) return hasTargetsAvailable
    ? translate('将{0}中的 {1} 个消息加入已有{2}', usingDraft ? translate('候选区') : translate('目标集合'), getClassifyTargetRefs(usingDraft ? draftUnits : targetUnits).length, typeName)
    : translate('请选择要加入已有{0}的目标消息', typeName);
  if (isClassifyType) {
    const existingClassifySource = sourceUnits.some(unit =>
      relations.find(relation => relation.id === unit.messageId)?.relationType?.toUpperCase() === 'CLASSIFY'
    );
    const targetCount = getClassifyTargetRefs(usingDraft ? draftUnits : targetUnits).length;
    if (existingClassifySource && joinOnlyAction) {
      if (!hasTargetsAvailable) return translate('请选择要加入已有分类的目标消息');
      return translate('将{0}中的 {1} 个消息加入已有分类', usingDraft ? translate('候选区') : translate('目标集合'), targetCount);
    }
    if (targetCount === 0) return translate('文本将作为分类名称，建立分类（无目标）');
    return translate('文本将作为分类名称，建立分类（{0} 个文本消息、排列关系消息、分类消息或归并关系消息目标）', targetCount);
  }
  if (isSummaryType) {
    const targetCount = getClassifyTargetRefs(usingDraft ? draftUnits : targetUnits).length;
    if (!hasTargetsAvailable) return translate('请在画布中选择要总结的目标消息');
    if (newMessageContent.trim().length === 0) return translate('请输入总结内容（不能为空）');
    return translate('文本将作为总结内容，建立总结关系（{0} 个目标）', targetCount);
  }
  if (isMergeType) {
    if (sourceUnits.length > 0) return translate('归并关系不需要来源消息，请清空来源集合');
    if (!hasTargetsAvailable) return translate('请在画布中选择要归并的目标消息');
    if (newMessageContent.trim().length > 0) return translate('归并关系不需要输入文本消息');
    return translate('建立归并关系（用{0}作目标，无需文本）', usingDraft ? translate('候选') : translate('目标集合'));
  }
  if (relationType === 'correct') {
    if (secondaryRelationType === 'width-adjustment') return hasInvalidCorrectTarget || !hasTargetsAvailable
      ? translate('请选择一条当前完整消息以调整宽度') : translate('发送宽度调整更正');
    if (!hasTargetsAvailable) return translate('请选择要更正的原始内容');
    if (hasCorrectionRelationTarget) return translate('关系消息不能作为更正目标，请选择普通文本消息');
    if (hasInvalidCorrectTarget) return translate('更正只能选择原始内容中的一个文本字段');
    return hasTextContent
      ? translate('将选中的原始内容修改为「{0}」', newMessageContent.trim())
      : translate('删除选中的原始内容片段');
  }
  if (isNotifyType) {
    if (input.notifyRecipientLabel && !hasAttentionNotifyTarget) return input.notifyRecipientLabel;
    if (!hasAttentionNotifyTarget) return translate('请选择有其他作者或关注者的目标消息');
    if (sourceUnits.length === 0 && newMessageContent.trim().length === 0) return translate('请输入通知内容或选择来源消息');
    return input.notifyRecipientLabel ?? translate('发送通知（通知目标作者及关注者）');
  }
  if (isGovernanceOrOpsType) {
    const govTypeLabel = relationType === "proposal" ? translate('提案') : relationType === "code_change" ? translate('代码') : translate('运营');
    if (sourceUnits.length > 0)
      return translate('请清空来源集合（{0}消息不需要来源）', govTypeLabel);
    // 分配收入
    if (relationType === 'proposal' && secondaryRelationType === '分配收入') {
      if (hasTargetsAvailable) return translate('分配收入提案不能选择目标，请清空目标集合');
      if (newMessageContent.trim().length > 0) return translate('分配收入提案不需要输入文本，请清空文本框');
      return translate('发送分配收入提案（将当前收入池余额按规则分配给社区成员）');
    }
    if (relationType === 'proposal' && secondaryRelationType === '充值分账') {
      return translate('发送充值分账提案（提交后验证指定与会者）');
    }
    // 终止结算
    if (relationType === 'proposal' && secondaryRelationType === '终止结算') {
      if (!hasTargetsAvailable) return translate('请选择目标提案消息');
      if (!targetUnits.some(t => msgMap.get(t.messageId)?.kind === 'governance'))
        return translate('终止结算的目标必须是提案消息');
      return translate('发送终止结算提案');
    }
    const usingDraft2 = draftUnits.length > 0;
    const targetCount = (usingDraft2 ? draftUnits : targetUnits).length;
    if (!hasTargetsAvailable && newMessageContent.trim().length === 0)
      return translate('请输入{0}内容或选择目标消息', govTypeLabel);
    if (targetCount > 0 && newMessageContent.trim().length > 0)
      return translate('文本将作为{0}正文，发送{1}消息（引用 {2} 个目标）', govTypeLabel, govTypeLabel, targetCount);
    if (targetCount > 0)
      return translate('发送{0}消息（引用 {1} 个目标，无正文）', govTypeLabel, targetCount);
    return translate('文本将作为{0}正文，发送{1}消息', govTypeLabel, govTypeLabel);
  }
  if (isAgreeDisagreeType) {
    if (!hasTargetsAvailable) return translate('请在画布中选择目标消息');
    return newMessageContent.trim().length > 0
      ? translate('发送消息并建立「{0}」关系（用{1}作目标）', typeName, usingDraft ? translate('候选') : translate('目标集合'))
      : translate('建立纯站队「{0}」关系（用{1}作目标，无需文本）', typeName, usingDraft ? translate('候选') : translate('目标集合'));
  }
  if (isArrangeType) {
    if (!hasTargetsAvailable) return translate('请在画布中选择目标消息');
    const layoutLabel = secondaryRelationType === 'horizontal' ? translate('横排') : translate('纵排');
    return newMessageContent.trim().length > 0
      ? translate('发送消息并建立「{0}」关系（{1}，文本消息加入排列框架）', typeName, layoutLabel)
      : translate('建立「{0}」关系（{1}，用{2}作目标，无需文本）', typeName, layoutLabel, usingDraft ? translate('候选') : translate('目标集合'));
  }
  // TAG + secondary = recommend/archive: quick inline-badge shortcut
  if (isTagWithInlineBadge) {
    if (!hasTargetsAvailable) return translate('请在画布中选择目标消息');
    const secName = relationDisplayName(secondaryRelationType as RelationType);
    if (['attention','block'].includes(secondaryRelationType)) return subType === 'YES' || subType === 'NO'
      ? translate('建立「{0}－{1}」标注', secName, subType === 'YES' ? translate('是') : translate('否'))
      : translate('请选择标注原因：是或否');
    if (subType === 'CUSTOM') {
      if (!input.subTypeCustomLabel?.trim()) return translate('请输入自定义标注原因');
    }
    return translate('{0}「{1}」关系（用{2}作目标）', newMessageContent.trim()?translate('发送文本消息并建立'):translate('建立'), secName, usingDraft ? translate('候选') : translate('目标集合'));
  }
  // TAG + secondary = none: invalid state prompt
  if (relationType === "tag" && secondaryRelationType === "none") {
    return translate('请先选择推荐或冷藏');
  }
  // TAG + secondary = existing tag label: quick re-annotation shortcut
  if (isTagWithQuickAnnotate) {
    if (!hasTargetsAvailable) return translate('请在画布中选择目标消息');
    return translate('快速标注「{0}」（用{1}作目标）', secondaryRelationType, usingDraft ? translate('候选') : translate('目标集合'));
  }
  if (draftUnits.length === 0 && sourceUnits.length > 0 && targetUnits.length > 0) {
    return translate('建立「{0}」关系（来源集合 → 目标集合）', typeName);
  }
  if (!hasTargetsAvailable) return translate('请在画布中选择目标消息');
  if (newMessageContent.trim().length === 0) return translate('请输入消息内容（将作为来源）');
  return translate('发送消息并建立「{0}」关系（用{1}作目标）', typeName, usingDraft ? translate('候选') : translate('目标集合'));
}
