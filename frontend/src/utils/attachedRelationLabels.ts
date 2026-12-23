import { relationDisplayName } from '../i18n/relations';
import { translate, type Message } from '../i18n/messages';
import type { RelationPayload } from '../types';
import { getPresentationSpec } from '../types';
import type { DemoMessage } from './modelBridge';

const SUB_TYPE_LABELS: Record<string, Message> = {
  SPAM: '垃圾', OFFTOPIC: '跑题', LOWVALUE: '低质', IMPORTANT: '重要',
};

type LabelFormatter = (source: Message) => string;

export function replyAdditionalDisplayLabel(value: string, label: LabelFormatter = translate): string {
  const normalized = value.trim().toLowerCase();
  if (normalized === 'question' || normalized === '疑问') return label('疑问');
  if (normalized === 'answer' || normalized === '回答') return label('回答');
  return label('回复');
}

const presenterLabels = ['赞同', '反对', '补充', '追问', '模型关联', '异议', '澄清'] as const;

/** Match only reserved codes and known presenter actions, preserving authored labels. */
export function referenceDisplayLabel(value: string, label: LabelFormatter = translate, source?: string): string {
  if (source === 'zhihu-local-view' && value === '阅读本地目标原文（来源引用，非表态）') return label(value);
  if (source === 'gonglun-local-comment') {
    const intent = presenterLabels.find(item => item === value);
    if (intent) return label(intent);
  }
  switch (value.trim().toLowerCase()) {
    case 'evidence': return label('证据');
    case 'delegation':
    case '完成委托': return label('完成委托');
    case 'reference':
    case 'ref': return label('引用');
    default: return value.trim();
  }
}

export const MAX_CUSTOM_LABEL_LENGTH = 20;

export function truncateCustomLabel(value: string, maxLength = MAX_CUSTOM_LABEL_LENGTH): string {
  const normalized = value.trim();
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength)}…` : normalized;
}

function getReasonLabel(payload: RelationPayload | undefined, label: LabelFormatter = translate): string | undefined {
  if (!payload?.subType) return undefined;
  if (payload.subType === 'CUSTOM') {
    return payload.customLabel ? truncateCustomLabel(payload.customLabel) : label('自定义');
  }
  return Object.hasOwn(SUB_TYPE_LABELS, payload.subType) ? label(SUB_TYPE_LABELS[payload.subType]) : payload.subType;
}

/** Secondary labels belong to the compact list record's content, not its type badge. */
export function getRelationRecordContentLabel(message: DemoMessage) {
  return recordLabel(message, translate);
}

/** Equality checks against persisted parts must be independent of the UI language. */
export function getStoredRelationRecordLabel(message: DemoMessage) {
  return recordLabel(message, source => source);
}

function recordLabel(message: DemoMessage, t: LabelFormatter): string | undefined {
  const type = message.relationType;
  const payload = message.relationPayload;
  if(type==='review')return payload?.verdict==='pass'?t('通过'):payload?.verdict==='reject'?t('不通过'):undefined;
  if (type === 'correct') return payload?.correctionKind === 'WIDTH' ? `${payload.correctionWidth} px` : undefined;
  if (type === 'recommend' || type === 'archive') {
    return payload?.subType === 'CUSTOM' ? payload.customLabel?.trim() || t('自定义') : getReasonLabel(payload, t);
  }
  if (type === 'attention' || type === 'block') {
    if (payload?.subType === 'YES') return t('是');
    if (payload?.subType === 'NO') return t('否');
  }
  const label = payload?.label?.trim();
  if (!label) return undefined;
  const display = type === 'reply' ? replyAdditionalDisplayLabel(label, t) : type === 'reference' ? referenceDisplayLabel(label, t, payload?.source) : label;
  const role = type ?? 'relation';
  if (label === getPresentationSpec(role).label || type === 'reply' && display === t('回复')) return;
  if (type === 'reference' && ['reference', 'ref'].includes(label.toLowerCase())) return;
  return display;
}

const OPERATION_LABELS: Record<string, string> = {
  get DISTRIBUTE_REVENUE() { return translate('分配收入'); },
  get ALLOCATE_REVENUE() { return translate('分配收入'); },
  get TERMINATE_SETTLEMENT() { return translate('终止结算'); },
  get RECHARGE() { return translate('充值分账'); },
  get RECHARGE_SPLIT() { return translate('充值分账'); },
  get REVENUE_INJECTION() { return translate('运营收入注入'); },
  get INJECT_OPERATING_REVENUE() { return translate('运营收入注入'); },
};

/** Gets the specific type label for a relation message, including its secondary relation. */
export function getRelationMessageLabel(message: DemoMessage): string | undefined {
  const relationType = String(message.relationType ?? '').toLowerCase();
  const payload = message.relationPayload;
  if(relationType==='review')return payload?.verdict==='pass'?translate('审核 · 通过'):payload?.verdict==='reject'?translate('审核 · 不通过'):translate('审核');
  if (relationType === 'correct') return translate('更正 · {0}', payload?.correctionKind === 'WIDTH' ? translate('宽度调整') : translate('修正文字'));
  if (message.kind !== 'relation' && message.backendKind !== 'GOVERNANCE') return undefined;
  if (relationType === 'delegation') {
    return payload?.delegationKind === 'FULFILL' ? translate('完成委托') : translate('创建委托');
  }
  if (relationType === 'reply' && payload?.label) return replyAdditionalDisplayLabel(payload.label);
  if (relationType === 'proposal' || message.backendKind === 'GOVERNANCE') {
    const operation = payload?.operationType;
    if (operation && OPERATION_LABELS[String(operation).toUpperCase()]) return OPERATION_LABELS[String(operation).toUpperCase()];
  }
  if (relationType === 'recommend' || relationType === 'archive') {
    const base = relationDisplayName(relationType);
    const reason = getReasonLabel(payload);
    return reason ? `${base} · ${reason}` : base;
  }
  const label = payload?.label?.trim();
  if (label && label === getPresentationSpec(relationType).label && !['tag','reference'].includes(relationType)) return relationDisplayName(relationType);
  if (label) return relationType === 'reference' ? referenceDisplayLabel(label, translate, payload?.source) : label;
  return undefined;
}

