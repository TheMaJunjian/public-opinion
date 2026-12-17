import { invitationActions } from '@gonglun/core';
import type { UserView as User, MessageView as Message, RelationType, TargetRef, RelationTargetLayout, RelationPayload, RelationView as Relation } from '@gonglun/core';
export type { UserView as User, ScopeView, MessageView as Message, RelationType, TargetRef, RelationTargetLayout, RelationPayload, RelationView as Relation, StakeItem, MessageStakes } from '@gonglun/core';

// ============================================================
// Presentation Layer — PresentationSpec abstraction
// ============================================================

/**
 * PresentationKind — how a relation message is rendered.
 *
 * This abstraction decouples GraphView from the assumption "relation = edge".
 * Adding a new relation type only requires:
 *   1. Adding its type string to RelationType
 *   2. Adding a PresentationSpec entry in PRESENTATION_SPECS
 *   3. Optionally adding rendering logic for a new PresentationKind
 */
export type PresentationKind =
  | 'edge-label'        // Directed connector with a clickable label
  | 'decoration'        // Badge/decoration attached to target message card (right side)
  | 'decoration-label'  // Text label badge attached to target message card
  | 'arrange-frame'     // Border frame wrapping target messages (vertical or horizontal layout)
  | 'frame-group'       // Frames a group of messages
  | 'replace-overlay'   // Overlays / replaces the target message display (e.g. SUMMARY)
  | 'correction-badge'  // Small badge inside source message card; source replaces target (CORRECT)
  | 'inline-badge'      // Small inline badge on target message
  | 'proposal-card'     // Governance proposal card with vote/settlement lifecycle
  | 'code-card';        // Code change proposal card with vote/deploy lifecycle

export interface PresentationSpec {
  /** How this relation is rendered */
  kind: PresentationKind;
  /** Display label (Chinese) */
  label: string;
  /**
   * Tailwind color name (without prefix), e.g. 'blue', 'green', 'red'.
   * Used to derive bg-{color}-100, text-{color}-700, border-{color}-400, etc.
   */
  color: string;
  /** Whether this relation type counts as a positive/negative stance vote */
  stanceEffect?: 'support' | 'oppose';
  /**
   * Whether this relation type participates in building the tree view.
   * Tree-forming relations make the source message a "child" of the target.
   */
  formsTrees?: boolean;
  /**
   * True for arrange-frame and frame-group types.
   * These relations cluster all their target messages into the same column
   * and wrap them in a visible border frame.
   * Layout pipeline: target messages are stacked with zero gap (same column).
   */
  groupsTargets?: boolean;
  /**
   * True for replace-overlay types (SUMMARY) and correction-badge types (CORRECT).
   * The source message visually replaces / covers the target message(s) in the
   * non-linear view.  The source is still placed in the same column as the
   * target (same-column stacking, like arrange), but is presented as the
   * authoritative content with the original dimmed or accessible via double-click.
   */
  replacesTarget?: boolean;
  /**
   * True for container-type relations (CLASSIFY, MERGE, SUMMARY).
   * Container relations group messages but do NOT count as focus-distance hops.
   * In focus mode, container cards appear at the hop distance of their nearest
   * connected message; their children are expanded at that distance + 1.
   */
  isContainer?: boolean;
}

/**
 * Central registry mapping relation type strings to their presentation spec.
 * To add a new relation type, add an entry here — no GraphView changes needed.
 */
export const PRESENTATION_SPECS: Record<string, PresentationSpec> = {
  REVIEW: {kind:'edge-label',label:'审核',color:'indigo'},
  // Display-only verdict regions; submissions still use the native REVIEW relation.
  'REVIEW-PASS': {kind:'edge-label',label:'审核通过',color:'green'},
  'REVIEW-REJECT': {kind:'edge-label',label:'审核不通过',color:'red'},
  'REVIEW-APPEAL': {kind:'edge-label',label:'复核申请',color:'indigo'},
  'REVIEW-SETTLE': {kind:'edge-label',label:'审核结算',color:'indigo'},
  'REVIEW-FINALIZE': {kind:'edge-label',label:'审核资金划转',color:'indigo'},
  REVIEW_RECORD: {kind:'edge-label',label:'审核记录',color:'indigo'},
  'REVIEW-ENROLLMENT': {kind:'edge-label',label:'纳入审核',color:'indigo'},
  ANNOTATION:  { kind: 'edge-label',        label: '注释', color: 'blue',   formsTrees: false },
  REFERENCE:   { kind: 'edge-label',        label: '引用', color: 'indigo', formsTrees: false },
  REPLY:       { kind: 'edge-label',        label: '回复', color: 'blue',   formsTrees: true  },
  NOTIFY:      { kind: 'edge-label',        label: '通知', color: 'cyan',   formsTrees: false },
  AGREE:       { kind: 'decoration',        label: '赞同', color: 'green',  stanceEffect: 'support' },
  DISAGREE:    { kind: 'decoration',        label: '反对', color: 'red',    stanceEffect: 'oppose'  },
  TAG:         { kind: 'decoration-label',  label: '标注', color: 'yellow', formsTrees: false },
  READ:        { kind: 'inline-badge',      label: '已读', color: 'green', formsTrees: false },
  UNREAD:      { kind: 'inline-badge',      label: '未读', color: 'red', formsTrees: false },
  CORRECT:     { kind: 'correction-badge',  label: '更正', color: 'yellow', formsTrees: true,  replacesTarget: true  },
  ARRANGE:     { kind: 'arrange-frame',     label: '排列', color: 'purple', formsTrees: true,  groupsTargets: true,  isContainer: true  },
  CLASSIFY:    { kind: 'frame-group',       label: '分类', color: 'gray',   formsTrees: false, groupsTargets: true,   isContainer: true  },
  MERGE:       { kind: 'frame-group',       label: '归并', color: 'gray',   formsTrees: false, groupsTargets: true,   isContainer: true  },
  SUMMARY:     { kind: 'replace-overlay',   label: '总结', color: 'amber',  formsTrees: false, replacesTarget: true, groupsTargets: true, isContainer: true  },
  RECOMMEND:   { kind: 'inline-badge',      label: '推荐', color: 'orange', formsTrees: false },
  ARCHIVE:     { kind: 'inline-badge',      label: '冷藏', color: 'slate',  formsTrees: false },
  ATTENTION:   { kind: 'inline-badge',      label: '关注', color: 'cyan',   formsTrees: false },
  BLOCK:       { kind: 'inline-badge',      label: '拉黑', color: 'red',    formsTrees: false },
  PROPOSAL:    { kind: 'edge-label',        label: '🏛️ 提案', color: 'amber',  formsTrees: false },
  DELEGATION:  { kind: 'edge-label',        label: '🤝 委托', color: 'green',   formsTrees: false },
  CODE_CHANGE: { kind: 'edge-label',        label: '💻 代码', color: 'teal',  formsTrees: false },
  OPERATIONS:  { kind: 'edge-label',        label: '📊 运营', color: 'cyan',   formsTrees: false },
  AUTHORIZE:   { kind: 'edge-label',        label: '授权生效', color: 'green', formsTrees: false },
  JOIN:        { kind: 'edge-label',        label: '加入', color: 'slate',  formsTrees: false, isContainer: false },
};

/** Get the presentation spec for a relation type, with a sensible default.
 * Accepts both UPPERCASE (backend/canonical) and lowercase (bridge/internal) keys. */
export function getPresentationSpec(relationType: string): PresentationSpec {
  const action = relationType.toLowerCase().replace('_', '-');
  if (Object.hasOwn(invitationActions, action)) return {
    kind: 'edge-label', label: invitationActions[action as keyof typeof invitationActions], color: 'blue', formsTrees: false,
  };
  return (
    PRESENTATION_SPECS[relationType] ??
    PRESENTATION_SPECS[relationType.toUpperCase()] ??
    {
      kind: 'edge-label',
      label: relationType,
      color: 'gray',
      formsTrees: false,
    }
  );
}

// ============================================================
// Graph / View Model
// ============================================================

/** Stance statistics for a message (support/oppose counts) */
export interface StanceStats {
  support: number;
  oppose: number;
}

/**
 * A node in the message tree view.
 * Relations with formsTrees=true cause the source message to appear
 * as a child node under the target message.
 */
export interface MessageNode {
  message: Message;
  /** The relation type that connected this node to its parent */
  relationType?: RelationType;
  relationId?: string;
  children: MessageNode[];
}

// ============================================================
// Helper Utilities for TargetRef
// ============================================================

/** Extract all message IDs that a TargetRef array points to */
export function getTargetMessageIds(targetRefs: TargetRef[]): string[] {
  return targetRefs
    .filter((r): r is Extract<TargetRef, { kind: 'message' | 'text-fragment' }> =>
      r.kind === 'message' || r.kind === 'text-fragment',
    )
    .map(r => r.messageId);
}

/** Extract all relation IDs that a TargetRef array points to */
export function getTargetRelationIds(targetRefs: TargetRef[]): string[] {
  return targetRefs
    .filter((r): r is Extract<TargetRef, { kind: 'relation' }> => r.kind === 'relation')
    .map(r => r.relationId);
}

export function getRelationLabel(payload: RelationPayload | undefined): string | undefined {
  return payload?.label?.trim() || undefined;
}

export function getRelationTitle(payload: RelationPayload | undefined): string | undefined {
  return payload?.title?.trim() || payload?.content?.trim() || undefined;
}

export function getRelationTargetLayout(relation: Pick<Relation, 'relationType' | 'payload'>): RelationTargetLayout {
  if (relation.payload?.targetLayout) return relation.payload.targetLayout;
  const type = relation.relationType.toUpperCase();
  return (type === 'MERGE' || type === 'SUMMARY') ? 'multi-column' : 'single-column';
}

// ============================================================
// Draft / Selection Types
// ============================================================

/**
 * A selectable unit in the draft/sources/targets system.
 * Discriminated union to support text messages, text fragments, and relation messages.
 */
export type DraftItem =
  | { type: 'message'; id: string }
  | { type: 'text-fragment'; messageId: string; text: string; hash: string }
  | { type: 'relation'; id: string; part?: 'label' | 'decoration' | 'frame' | 'whole' };

// ============================================================
// Pagination
// ============================================================

export interface PaginatedResponse<T> {
  data: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

// ============================================================
// Tailwind Color Utilities (derived from PresentationSpec)
// ============================================================

/** Get the Tailwind border color class for a relation type's connector line */
export function getConnectorColorClass(relationType: string): string {
  const spec = getPresentationSpec(relationType);
  const COLOR_BORDER: Record<string, string> = {
    blue:   'border-[color:var(--line-utility-blue-400)]',
    indigo: 'border-[color:var(--line-utility-indigo-400)]',
    green:  'border-[color:var(--line-utility-green-400)]',
    red:    'border-[color:var(--line-utility-red-400)]',
    yellow: 'border-[color:var(--line-utility-yellow-400)]',
    purple: 'border-[color:var(--line-utility-purple-400)]',
    orange: 'border-[color:var(--line-utility-orange-400)]',
    amber:  'border-[color:var(--line-utility-amber-400)]',
    gray:   'border-[color:var(--line-utility-gray-300)]',
    slate:  'border-[color:var(--line-utility-slate-300)]',
  };
  return COLOR_BORDER[spec.color] ?? 'border-[color:var(--line-utility-gray-300)]';
}

// ============================================================
// Points & Ledger Types (Phase 1)
// ============================================================

export interface PointsBalance {
  points: {
    available: number;
    locked: number;
  };
  balance: {
    amount: number;
    debtFrozen: boolean;
  };
  breakdown: {
    initialMinted: number;
    totalEarned: number;   // 收益（结算成功）
    totalLost: number;     // 损失（结算失败）
    totalProtocolFees: number; // 进入收入池的协议手续费
  };
}

export interface UsagePointProgress {
  earned: number;
  totalEarned: number;
  roundId: string;
  waitSeconds: number;
  remainingMs: number;
  refreshInMs: number;
  awarded: boolean;
}

export interface PointTransactionMessage {
  messageId: string;
  messageRevision?: number;
  /** Content-derived metadata may be removed when the message is restricted. */
  messageType?: string;
  summary?: string;
  scopeMessageId?: string;
  roundId?: string;
}

export interface PointTransaction {
  id: string;
  /** All ledger entries committed by one operation, including multiple messages. */
  operationId?: string;
  type: string; // MINT | UNLOCK | LOCK | SPEND | TRANSFER
  amount: number;
  balanceAfter: number;
  createdAt: string;
  /** The native ledger identity survives content redaction. */
  messageId?: string;
  messageRevision?: number;
  reason?: string;
  lockedDelta?: number;
  entryCount?: number;
  entries?: PointTransaction[];
  /** Compact economic reasons; source identity allows independent content redaction. */
  reasonDetails?: Array<{ reason: string; amount: number; lockedDelta: number; messageId?: string; messageRevision?: number }>;
  messages?: PointTransactionMessage[];
  data?: Record<string, unknown> | null;
}

export interface CurrentRule {
  id: string;
  version: number;
  status: string;
  description: string | null;
  parameters: Record<string, unknown>;
  createdAt: string;
}

// ============================================================
// Stake & BetPool Types (Phase 2)
// ============================================================

export interface StakeResult {
  message: string;
  stakeId: string;
  side: 'PRO' | 'CON';
  amount: number;
  newAvailable: number;
  newLocked: number;
  newBalance: number;
}

// ============================================================
// Settlement Types (Phase 3)
// ============================================================

export interface VoteStakeItem {
  id: string;
  vote: 'TRUE' | 'FALSE';
  amount: number;
  createdAt: string;
  user: User;
}

export interface SettlementRoundItem {
  reference?: import('@gonglun/core').Reference;
  subjectReference?: import('@gonglun/core').Reference;
  id: string;
  roundMessageId?: string;
  messageId: string;
  createdByUserId: string;
  createdBy: User;
  status: 'OPEN' | 'VOTING' | 'SETTLED' | 'CANCELLED';
  settlementType: 'TRUTH' | 'VALUE';
  result: 'TRUE' | 'FALSE' | 'UNKNOWN' | null;
  previousRoundId: string | null;
  openedAt: string;
  closedAt: string | null;
  endsAt?: string | null;
  note: string | null;
  settlementPro?: number | null;
  settlementCon?: number | null;
  totalProAtSettlement?: number | null;
  totalConAtSettlement?: number | null;
  votes?: VoteStakeItem[];
  _count?: { votes: number };
  weights?: { TRUE: number; FALSE: number; UNKNOWN: number };
  roundWeights?: { TRUE: number; FALSE: number; UNKNOWN: number };
  personalSettlement?: { principal: number; stakePrincipal: number; protocolFee: number; change: number; after: number; previousAfter?: number };
}

export interface SettlementResult {
  message: string;
  roundId: string;
  messageId: string;
  resultContent?: string;
  settlementType?: 'TRUTH' | 'VALUE';
  result: 'TRUE' | 'FALSE' | 'UNKNOWN' | null;
  status?: SettlementRoundItem['status'];
  endsAt?: string | null;
  weights: { TRUE: number; FALSE: number; UNKNOWN: number };
  totalPro: number;
  totalCon: number;
  resultMessage?: {
    id: string;
    createdAt: string;
    createdBy?: { username?: string | null } | null;
  };
  affectedUsers: number;
}

export interface VoteCastResult {
  message: string;
  voteId: string;
  vote: 'TRUE' | 'FALSE';
  amount: number;
  newAvailable: number;
  newLocked: number;
  newBalance: number;
}

// ============================================================
// Stance Types (Phase 5)
// ============================================================

export interface StanceRelation {
  kind: 'relation';
  id: string;
  relationMessageId: string;
  scopeMessageId: string | null;
  scopeTitle: string;
  type: string;      // AGREE | DISAGREE
  amount: number;
  stakeId?: string | null;
  targetMessageId: string | null;
  messageKind: string;           // kind of the target message
  targetRelationType: string | null;  // relationType if target is RELATION
  content: string;               // display text derived from target
  createdAt: string;
}

export interface StanceStake {
  kind: 'stake';
  id: string;
  scopeMessageId: string | null;
  scopeTitle: string;
  messageId: string;
  messageKind: string;  // TEXT | RELATION | ROUND | ROUND_RESULT | GOVERNANCE | CODE
  content: string;
  amount: number;
  createdAt: string;
}

export interface StanceTag {
  kind: 'tag';
  id: string;
  relationMessageId: string;
  scopeMessageId: string | null;
  scopeTitle: string;
  relationType: string;  // TAG | RECOMMEND | ARCHIVE
  label: string;
  subType: string | null;      // SPAM | OFFTOPIC | LOWVALUE | IMPORTANT | CUSTOM
  customLabel: string | null;
  targetMessageId: string | null;
  stakeId?: string | null;
  amount: number;
  createdAt: string;
}

export interface StanceHistoryResponse {
  user: { id: string };
  stances: {
    relations: StanceRelation[];
    stakes: StanceStake[];
    tags: StanceTag[];
  };
  pagination: {
    page: number;
    limit: number;
    totalRelations: number;
    totalStakes: number;
    totalTags: number;
  };
}

// ============================================================
// Phase 6: Clean View Filter Rules
// ============================================================

/**
 * 清爽视图过滤器规则 — 可组合的多维过滤条件。
 * 每条规则是一个独立判断函数，所有规则之间为 AND 关系。
 * 与会者可以自由组合规则来投影消息图的不同切片。
 */
export type CleanFilterRule =
  | { id: string; kind: 'time'; from: string; to: string }
  | { id: string; kind: 'sender'; username: string }
  | { id: string; kind: 'tag'; tagType: string; minCount: number }
  | { id: string; kind: 'stake'; minAmount: number; side?: 'PRO' | 'CON' }
  | { id: string; kind: 'rounds'; minRounds: number }
  | { id: string; kind: 'participants'; minCount: number }
  | { id: string; kind: 'messageType'; messageTypes: string[] }
  | { id: string; kind: 'relationType'; relationType: string };

/** 过滤器规则中文标签 */
export const CLEAN_FILTER_LABELS: Record<CleanFilterRule['kind'], string> = {
  time:         '按发送时间',
  sender:       '按发送者',
  tag:          '按标签',
  stake:        '按押注额度',
  rounds:       '按结算轮次',
  participants: '按站队人数',
  messageType:  '按消息类型',
  relationType: '按关系类型',
};

export const CLEAN_MESSAGE_TYPES = [
  ['TEXT', '文本'], ['CLASSIFY', '分类'], ['SUMMARY', '总结'], ['PROPOSAL', '提案'],
  ['DELEGATION', '委托'], ['CODE_CHANGE', '代码'], ['OPERATIONS', '运营'],
  ['ANNOTATION', '注释'], ['REFERENCE', '引用'], ['REPLY', '回复'], ['NOTIFY', '通知'],
  ['AGREE', '赞同'], ['DISAGREE', '反对'], ['CORRECT', '更正'], ['MERGE', '归并'],
  ['ARRANGE', '排列'], ['JOIN', '加入'], ['RECOMMEND', '推荐'], ['ARCHIVE', '冷藏'],
  ['TAG', '标注'], ['ATTENTION', '关注'], ['BLOCK', '拉黑'], ['ROUND', '结算'], ['ROUND_RESULT', '结算结果'],
] as const;
export const CLEAN_CONTENT_TYPES: readonly string[] = ['TEXT', 'CLASSIFY', 'SUMMARY', 'PROPOSAL', 'DELEGATION', 'CODE_CHANGE', 'OPERATIONS'];

/** 过滤器规则默认值 */
export function defaultCleanRule(kind: CleanFilterRule['kind']): CleanFilterRule {
  const id = `cf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  switch (kind) {
    case 'time':         return { id, kind: 'time', from: '', to: '' };
    case 'sender':       return { id, kind: 'sender', username: '' };
    case 'tag':          return { id, kind: 'tag', tagType: 'ARCHIVE', minCount: 5 };
    case 'stake':        return { id, kind: 'stake', minAmount: 50 };
    case 'rounds':       return { id, kind: 'rounds', minRounds: 2 };
    case 'participants': return { id, kind: 'participants', minCount: 8 };
    case 'messageType':  return { id, kind: 'messageType', messageTypes: ['TEXT'] };
    case 'relationType': return { id, kind: 'relationType', relationType: 'OPERATIONS' };
  }
}

// ============================================================
// Phase 6: Audit Log, Revenue & Governance Types
// ============================================================

export interface AuditLogEntry {
  id: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  scopeMessageId: string | null;
  createdAt: string;
  data?: AuditLogData | null;
  actor?: { id: string; username: string } | null;
}

export interface AuditLogData {
  summary: string;
  details: Record<string, unknown>;
  version: number;
}

export interface RevenuePoolData {
  id: string;
  totalReceived: number;
  totalDistributed: number;
  balance: number;
  updatedAt: string;
}

export interface RevenueDistributionItem {
  id: string;
  userId: string;
  user: { id: string; username: string };
  amount: number;
  createdAt: string;
}
