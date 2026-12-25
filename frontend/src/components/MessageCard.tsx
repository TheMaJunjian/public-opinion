import { useTranslation } from '../i18n/useTranslation';
import type { DemoMessage, UnitSelection } from '../utils/modelBridge';
import DiscussionReplies from './DiscussionReplies';
import { isContentKind } from '../utils/modelBridge';
import HomeFilterBadge from './HomeFilterBadge';
import { relationDisplayName } from '../i18n/relations';
import { getRelationMessageLabel } from '../utils/attachedRelationLabels';
import MessageTextPart from './MessageTextPart';
import {FoldButton} from './ReadingFold';
import MessageBody from './MessageBody';
import GitCommentHistory from './GitCommentHistory';
import SettlementMessageContent from './SettlementMessageContent';
import MessageElement from './MessageElement';
import MessageCardSelfStake from './MessageCardSelfStake';
import { SpeakerTitle } from './SpeakerTitle';
import { WorkbenchInvitation } from './WorkbenchInvitations';
import MessageTypeDetails from './MessageTypeDetails';
import MessageMemberCount from './MessageMemberCount';
import { MessageDisplayMarker, PerspectiveNote } from './MessageDisplayHints';
import { displayBody, getMessageProminence, getMessageTypeLabel, getMessageTypeDetails, hasMetadataOnlyContent } from '../utils/messageDisplay';
import { activateMessageFromKeyboard } from '../utils/messageKeyboard';
import { stakeAppearanceAttributes, type StakeAmounts } from '../utils/stakeAppearance';
import StakeTierBadge, { SkinOrnament } from '../theme/StakeTierBadge';
import { ThemeLabel } from '../theme/ThemeIcon';

export interface MessageCardContext {
  isRelationRecord?: boolean;
  isWholeSelected?: boolean;
  isActiveText?: boolean;
  isOrganizationMessage?: boolean;
  isClassification?: boolean;
  isSummary?: boolean;
  isMerge?: boolean;
  isGovernanceMsg?: boolean;
  governanceColor?: string;
  organizationTitle?: string;
  memberCount?: number;
  directMemberCount?: number;
  relType?: string | null;
  settlementTargetId?: string | undefined;
  lastClickedMsgId?: string | null;
  readStatus?: 'READ' | 'UNREAD';
  preserveReadingLayout?: boolean;
  showReadStamp?: boolean;
  homeMatch?: boolean;
  homeReason?: string;
  homeContextRole?: 'source' | 'target' | 'source-target';
}

export interface MessageCardProps {
  selectionControl?: React.ReactNode;
  stakeCounts?: StakeAmounts;
  msg: DemoMessage;
  ctx: MessageCardContext;
  selectedUnits?: readonly UnitSelection[];
  onClick?: (e: React.MouseEvent, msgId: string) => void;
  onDoubleClick?: (e: React.MouseEvent, msgId: string) => void;
  onMouseDown?: (e: React.MouseEvent, msgId: string) => void;
  onMouseUp?: (e: React.MouseEvent, msgId: string) => void;
  /** Extra content rendered in the header right area (stances, stakes, settlement toggles) */
  headerExtra?: React.ReactNode;
  /** Override the default message title in the header. */
  headerLabel?: React.ReactNode;
  /** Content rendered at the far left of the header. */
  headerLeading?: React.ReactNode;
  /** Status rendered between the message ID and author. */
  headerBetweenIdAuthor?: React.ReactNode;
  /** Status rendered after the author. */
  headerAfterAuthor?: React.ReactNode;
  /** Extra badges below header (relation type, stance status, etc.) */
  badges?: React.ReactNode;
  /** Extra overlays (settlement panel, etc.) */
  overlays?: React.ReactNode;
  /** Click handler for settlement target link (ROUND/RESULT messages) */
  onSettlementTargetClick?: (e: React.MouseEvent, targetId: string) => void;
  /** Override readable content, including existing fragment highlights. */
  children?: React.ReactNode;
  /** onMouseUp handler for content area text selection */
  onContentMouseUp?: (e: React.MouseEvent, msgId: string) => void;
  relatedMessages?:React.ReactNode;
}

export default function MessageCard({
  msg,
  ctx,
  onClick,
  onDoubleClick,
  onMouseDown,
  onMouseUp,
  headerAfterAuthor,
  selectionControl,
  selectedUnits,
  headerBetweenIdAuthor,
  headerLeading,
  headerExtra,
  headerLabel,
  badges,
  overlays,
  onSettlementTargetClick,
  children,
  onContentMouseUp,
  relatedMessages,
  stakeCounts,
}: MessageCardProps) {
  const t = useTranslation();
  const {
    isWholeSelected, isActiveText, isOrganizationMessage, isRelationRecord,
    isClassification, isSummary, isMerge,
    isGovernanceMsg, governanceColor,
    organizationTitle, memberCount, directMemberCount,
    relType,
    settlementTargetId,
    lastClickedMsgId,
    readStatus,
    preserveReadingLayout,
    homeMatch,
    homeReason,
    homeContextRole,
  } = ctx;

  const bk = (msg as any).backendKind as string | undefined;
  const prominence = getMessageProminence(msg);
  const isDelegationMsg = msg.kind === 'relation' && msg.relationType === 'delegation';
  const delegationColor = 'var(--ink-f97316)';
  const govColor = governanceColor ?? (bk === 'GOVERNANCE' ? 'var(--ink-f59e0b)' : bk === 'CODE' ? 'var(--ink-3b82f6-2)' : 'var(--ink-10b981)');
  const organizationBackground = isSummary ? 'var(--surface-14352a)' : isMerge ? 'var(--surface-1e293b)' : 'var(--surface-1f1f1f)';
  const relationType = relType ?? msg.relationType ?? 'relation';
  const isStructuralOrganization = relationType === 'merge' || relationType === 'arrange';
  const baseRelationLabel = relationType.toLowerCase() === 'proposal' ? t('提案') : relationDisplayName(relationType);
  const typeDetails = getMessageTypeDetails(msg);
  const messageTypeLabel = typeDetails.length || msg.relationType === 'reference' || msg.relationType === 'tag'
    ? getMessageTypeLabel(msg)
    : isRelationRecord && msg.kind === 'relation'
    ? baseRelationLabel
    : relType != null && msg.kind === 'relation'
      ? getRelationMessageLabel(msg) ?? baseRelationLabel
      : getMessageTypeLabel(msg);
  const typeBadgeLabel = isClassification ? t('分类') : isSummary ? t('总结') : isMerge ? t('归并') : messageTypeLabel;
  const inlineRelationContent = !isStructuralOrganization && isRelationRecord && !isOrganizationMessage && children != null;
  const defaultHeaderLabel = msg.id;

  const cardBorder = isWholeSelected ? '2px solid var(--line-fbbf24)'
    : isRelationRecord ? isActiveText ? '2px dashed var(--line-0b84ff)' : '1px dashed var(--line-32363d)'
    : isOrganizationMessage ? isSummary ? '1px solid var(--line-rgba-52-211-153-0-7)' : isMerge ? '1px solid var(--line-rgba-148-163-184-0-75)' : '1px solid var(--line-444)'
      : isDelegationMsg ? `1px solid color-mix(in srgb, ${delegationColor} 40%, transparent)` : isGovernanceMsg ? `1px solid color-mix(in srgb, ${govColor} 26.67%, transparent)` : isActiveText ? '2px dashed var(--line-0b84ff)' : '1px solid var(--line-444)';

  return (
    <div
      key={msg.id}
      data-msgid={msg.id}
      data-reader-preview={msg.readerPreview}
      className="themed-message"
      {...stakeAppearanceAttributes(stakeCounts)}
      data-message-kind={msg.kind} data-skin-type={msg.relationType ?? msg.kind} data-skin-carrier={isOrganizationMessage ? "organization" : isRelationRecord ? "record" : "content"} data-active-text={isActiveText || undefined}
      data-whole-selected={isWholeSelected || undefined}
      data-relation-record={isRelationRecord || undefined}
      data-structural-card={isStructuralOrganization || undefined}
      role="group"
      tabIndex={0}
      aria-label={msg.readerPreview ? t('待发布的消息') : t('消息 {0}，{1}', msg.id, isWholeSelected ? t('已选中') : t('未选中'))}
      aria-keyshortcuts="Enter Space Shift+Enter"
      onKeyDown={activateMessageFromKeyboard}
      onClick={e => onClick?.(e, msg.id)}
      onDoubleClick={e => onDoubleClick?.(e, msg.id)}
      onMouseDown={e => onMouseDown?.(e, msg.id)}
      onMouseUp={e => onMouseUp?.(e, msg.id)}
      style={{
        position: 'relative',
        borderRadius: isRelationRecord ? 3 : isOrganizationMessage ? 8 : 6,
        borderTop: cardBorder,
        ...prominence.variables,
        borderRight: cardBorder,
        borderBottom: cardBorder,
        borderLeft: isWholeSelected
          ? '4px solid var(--line-fbbf24)'
          : isRelationRecord ? isActiveText ? '3px solid var(--line-0b84ff)' : '2px solid var(--line-4b5563)'
          : isOrganizationMessage ? `4px solid ${isSummary ? 'var(--line-34d399)' : isMerge ? 'var(--line-94a3b8)' : 'var(--line-6366f1)'}`
          : isDelegationMsg ? `3px solid ${delegationColor}` : isGovernanceMsg ? `3px solid ${govColor}` : cardBorder,
        backgroundColor: isWholeSelected
          ? 'var(--surface-rgba-91-65-0-0-55)'
          : isRelationRecord ? 'var(--surface-15171a)'
          : isDelegationMsg ? 'var(--surface-rgba-249-115-22-0-1)' : isOrganizationMessage ? organizationBackground
          : isGovernanceMsg ? 'var(--surface-1a1f2e)' : 'var(--surface-1f1f1f)',
        padding: isRelationRecord ? '4px 10px' : isOrganizationMessage ? '10px 12px' : '10px 14px',
        cursor: 'pointer',
        fontSize: isRelationRecord ? 12 : prominence.cssFontSize,
        backgroundImage: isRelationRecord ? undefined : prominence.backgroundImage,
        boxShadow: isRelationRecord ? undefined : prominence.boxShadow,
        outline: isWholeSelected ? 'none' : lastClickedMsgId === msg.id ? '1px dashed var(--line-0b84ff)' : 'none',
        userSelect: isActiveText ? 'text' : 'auto',
        opacity: readStatus === 'READ' ? 'var(--read-opacity)' : 1,
      }}
    >
      {/* Header */}
      <SkinOrnament />
      <div className="message-card-header" style={{
        fontSize: 11,
        opacity: isOrganizationMessage && !isRelationRecord ? 0.65 : 0.8,
        marginBottom: inlineRelationContent ? 0 : 4,
        display: 'flex',
        flexDirection: 'column',
        color: isOrganizationMessage && !isRelationRecord ? 'var(--ink-94a3b8)' : undefined,
      }}>
        <div className="message-card-header-row" style={{ display: 'flex', justifyContent: isRelationRecord ? 'flex-start' : 'space-between', alignItems: 'center', width: '100%', flexWrap: 'wrap', gap: '4px 8px' }}>
        <span className="message-card-header-main" style={{ minWidth: 0, maxWidth:'100%', overflowWrap: 'anywhere' }}>
          <span className="message-card-type-group">
          <FoldButton message={msg}/>
          {selectionControl}
          {headerLeading}
          <StakeTierBadge counts={stakeCounts} />
          <MessageElement data-skin-type-label="true" label={typeBadgeLabel} style={{ marginRight: 6, padding: '2px 6px', borderRadius: 4, background: isWholeSelected ? 'var(--surface-fbbf24)' : 'var(--surface-rgba-148-163-184-0-16)', color: isWholeSelected ? 'var(--ink-111827)' : 'var(--ink-cbd5e1)', border: isWholeSelected ? '1px solid var(--line-fbbf24)' : '1px solid var(--line-rgba-148-163-184-0-35)', fontWeight: 700, opacity: 1 }}>
            <ThemeLabel text={typeBadgeLabel} />
          </MessageElement>
          <MessageTypeDetails message={msg} />
          <GitCommentHistory message={msg} />
          {' '}
          <HomeFilterBadge label={homeMatch?t('命中'):homeContextRole==='source'?t('来源'):homeContextRole==='target'?t('目标'):homeContextRole==='source-target'?t('来源/目标'):homeReason?t('上下文'):null} reason={homeReason}/>
          <MessageCardSelfStake message={msg} />
          <WorkbenchInvitation message={msg} selectedUnits={selectedUnits} />
          <PerspectiveNote message={msg} />
          </span>
          <SpeakerTitle message={msg} withName />
          <span className="message-card-identity">
          {msg.readerPreview ? <span className="reader-preview-badge">{t('待发布')}</span>
            : <span className="message-card-id" title={msg.id}><bdi dir="ltr">{headerLabel ?? defaultHeaderLabel}</bdi></span>}
          {ctx.showReadStamp !== false && (readStatus === 'READ' || preserveReadingLayout) && <span className="message-read-stamp" aria-hidden={readStatus === 'READ' ? undefined : true}
            style={{ visibility: readStatus === 'READ' ? undefined : 'hidden' }}>{t('已阅')}</span>}
          {!msg.readerPreview && headerLeading === undefined && <MessageDisplayMarker messageId={msg.id} />}
          </span>
          {headerBetweenIdAuthor && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginLeft: 6, verticalAlign: 'middle', maxWidth: '100%', flexWrap: 'wrap' }}>{headerBetweenIdAuthor}</span>}
        </span>
        {inlineRelationContent && <MessageBody message={msg}><div style={{ display: 'contents' }} onMouseUp={e => onContentMouseUp?.(e, msg.id)}>{children}</div></MessageBody>}
        {isRelationRecord && badges}
        <span className="message-card-meta" style={{ textAlign: 'right', marginLeft: 'auto', maxWidth: '100%', ...(isRelationRecord ? { order: 2 } : {}) }}>
          <div className="message-card-actions" style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }}>
            {headerAfterAuthor}
            {headerExtra}
          </div>
        </span>
        </div>
      </div>

      {msg.previewStance && <div><span data-jump-msgids={msg.previewStance.id} className="reader-preview-badge">{msg.previewStance.label}</span></div>}
      {!isRelationRecord && badges}
      {!isStructuralOrganization && (isOrganizationMessage || ['classify', 'summary'].includes(msg.relationType ?? '')) && (
        <div className="message-card-content-row" style={{
          display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between',
          gap: 8, marginBottom: 6,
        }}>
          <div className="message-card-title" style={{
            fontWeight: isRelationRecord ? 500 : 600, color: isRelationRecord ? 'var(--ink-cbd5e1)' : 'var(--ink-f1f5f9)',
            flex: 1, minWidth: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
            userSelect: isActiveText ? 'text' : 'auto',
            cursor: isActiveText ? 'text' : 'inherit',
          }}>
          <MessageTextPart message={msg} activeText={isActiveText} onMouseUp={onContentMouseUp}
            displayedText={organizationTitle || (isClassification ? t('分类（{0}）', memberCount ?? 0)
              : isMerge ? t('归并（{0}）', memberCount ?? 0)
              : t('总结（{0}）', memberCount ?? 0))}
          /></div>
          {isClassification&&<span style={{
            fontSize: 11, fontWeight: 600, padding: '1px 8px', borderRadius: 999,
            background: 'var(--surface-rgba-2-150-80-0-2)', color: 'var(--ink-86efac)',
          }}>{t('双击进入分类')}</span>}
        </div>
      )}

      {/* Text selection mode indicator */}
      {!isStructuralOrganization && isActiveText && (isContentKind(msg.kind) || isOrganizationMessage) && (
        <div style={{ fontSize: 11, color: 'var(--ink-0b84ff)', marginBottom: 4 }}>{t('拖选文字即可选择片段，或点击已有高亮片段')}</div>
      )}

      {/* Content */}
      {!isOrganizationMessage&&!isStructuralOrganization&&!inlineRelationContent&&<MessageBody message={msg}>
      {!hasMetadataOnlyContent(msg) && !isStructuralOrganization && !isOrganizationMessage && !inlineRelationContent && msg.kind !== 'round' && msg.kind !== 'round_result' && !(children != null && (msg.kind === 'relation' || msg.kind === 'join')) && msg.parts?.some(part => part.type === 'text' || part.type === 'code' || part.type === 'web') ? (
        <div style={{ display: 'grid', gap: 8 }}>
          {msg.parts.filter(part => part.type === 'text' || part.type === 'code' || part.type === 'web').map(part => (
            <MessageTextPart key={part.id} message={msg} partId={part.id} activeText={isActiveText} onMouseUp={onContentMouseUp}>{msg.kind === 'normal' && msg.parts!.filter(item => ['text', 'code', 'web'].includes(item.type)).length === 1 ? children : undefined}</MessageTextPart>
          ))}
        </div>
      ) : !hasMetadataOnlyContent(msg) && !isStructuralOrganization && !isOrganizationMessage && !inlineRelationContent && (
        <div className="message-card-body" style={{ fontSize: isRelationRecord ? 12 : prominence.cssFontSize, color: isRelationRecord ? 'var(--ink-9ca3af)' : 'var(--ink-f5f5f5)' }} onMouseUp={e => onContentMouseUp?.(e, msg.id)}>
          {children != null ? children : (
            isContentKind(msg.kind) && (msg.kind === 'round' || msg.kind === 'round_result') ? (
            <SettlementMessageContent message={settlementTargetId?{...msg,settlementTargetId}:msg} onTargetClick={onSettlementTargetClick}/>
          ) : isContentKind(msg.kind) ? (
            <div style={{ whiteSpace: 'pre-wrap' }}>{displayBody(msg)}</div>
          ) : (
            <div style={{ whiteSpace: 'pre-wrap', fontSize: 12, color: 'var(--ink-d1d5db)' }}>{displayBody(msg)}</div>
          ))}
        </div>
      )}

      </MessageBody>}
      {/* Organization membership */}
      {(isOrganizationMessage || isStructuralOrganization) && (
        <div className="message-card-members" style={{ fontSize: 12, color: 'var(--ink-94a3b8)', display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <MessageMemberCount total={memberCount} direct={directMemberCount} />
        </div>
      )}

      {/* Overlays */}
      {relatedMessages}
      {overlays}
      <DiscussionReplies messageId={msg.id} />
    </div>
  );
}
