import { useTranslation } from '../../../i18n/useTranslation';
import React, {useLayoutEffect, useMemo, useRef, type ComponentProps, type ReactNode } from 'react';
import { correctionSummaryFields } from '@gonglun/core';
import RelatedMessages from '../../../components/RelatedMessages';
import CrossCanvasRelatedMessages from '../../../components/CrossCanvasRelatedMessages';
import { deriveCrossCanvasRelations } from '../../../utils/crossCanvasRelations';
import JoinRecordBadges from '../../../components/JoinRecordBadges';
import JoinEndpointType from '../../../components/JoinEndpointType';
import {indexRelatedMessages} from '../../../utils/relatedMessages';
import { useNavigate } from 'react-router-dom';
import { reviewRecordTarget } from '../../../utils/reviewRecords';
import MessageCard, { type MessageCardContext, type MessageCardProps } from '../../../components/MessageCard';
import MessageSettlementActions from '../../../components/MessageSettlementActions';
import {chronologicalOrder} from '../../../utils/discussionOrder';
import { MessageDisplayMarker, useReadingDisplayContext } from '../../../components/MessageDisplayHints';
import RoundHistory from '../../../components/RoundHistory';
import SettlementPanel from '../../../components/SettlementPanel';
import ReviewPanel from '../../../components/ReviewPanel';
import type { Relation } from '../../../types';
import { correctionDisplayText, getOrganizationTitle, hasMetadataOnlyContent } from '../../../utils/messageDisplay';
import { isWholeMessageSelection } from '../../../utils/messageElementSelection';
import { messageScopePath } from '../../../utils/messageRoutes';
import { type CorrectionVersion, type DemoEdge, type DemoMessage, isCardMessage, isContentKind, isReviewBallot, type RelationType, type UnitSelection } from '../../../utils/modelBridge';
import { createContainerOwnership } from '../model/ownership';
import { getJoinStatusPresentation, type JoinStatus } from '../model/membership';
import type { JoinEffectSource } from '../model/joinDisplay';
import type { ContainerEffect } from '../model/containerEffect';
import { filterMessageListContext } from '../projections/messageListContext';
import VirtualMessageList from '../../../components/VirtualMessageList';
import { renderSettlementContentWithTarget } from '../actions/messageRendering';
import {groupContainerJoinRecords,JOIN_TARGET_LOCATION_LABELS} from '../model/joinRecordGroups';
import type { BulkMessageSelection } from '../useBulkMessageSelection';

interface MessageCatalog {
  messages: DemoMessage[];
  edges: DemoEdge[];
  msgMap: Map<string, DemoMessage>;
  relationById: Map<string, Relation>;
  relationTypeByRelMsgId: Map<string, RelationType>;
  joinRelationsByTarget: Map<string, Relation[]>;
  joinRelationsBySource: Map<string, Relation[]>;
  effectiveJoinRelationIds: Set<string>;
  joinStatusByMessage?: ReadonlyMap<string, JoinStatus>;
  joinEffectSourcesByMessage?: ReadonlyMap<string, ReadonlySet<JoinEffectSource>>;
  containerOwnership?: ContainerEffect['ownership'];
  summaryCoverageByMessageId: Map<string, { summaryId: string; title: string }[]>;
  correctionVersions: Map<string, { current?: CorrectionVersion; versions: CorrectionVersion[] }>;
}
interface MessageDisplay {
  embeddedMessageIds: Set<string>;
  suppressedRelIds: Set<string>;
  rejectedContainerIds: Set<string>;
  overriddenStanceRelIds: Set<string>;
  readStatusByMessageId: Map<string, 'READ' | 'UNREAD'>;
  preserveReadingLayout?: boolean;
  homeMatchIds?: Set<string>;
  homeReasonByMessageId?: Map<string,string>;
  homeDisplayRoleByMessageId: Map<string, 'source' | 'target' | 'source-target'>;
  authorStakes: Record<string, number>;
  stakeCounts: Record<string, { truth: { pro: number; con: number }; value: { pro: number; con: number } }>;
  correctionFilterTargetId: string | null;
  joinFilterTargetId: string | null;
}
interface ListComparison {
  comparisonReviewed: boolean;
  comparisonTargetId: string | null;
  comparisonRecommendedDisplay: 'agree' | 'disagree';
  activeStanceByRelMsgId: Map<string, { targetRelId: string; type: 'agree' | 'disagree' }>;
  activeStanceMap: Map<string, { relMsgId: string; type: 'agree' | 'disagree' }>;
}
interface ListSettlement {
  settlementOpenMsgId: string | null;
  settlementOpenType: 'TRUTH' | 'VALUE' | 'REVIEW' | null;
  settlementEntryHighlight: ComponentProps<typeof SettlementPanel>['entryHighlight'];
  closeSettlement: () => void;
  openSettlement: (messageId: string, type?: 'TRUTH' | 'VALUE') => void;
  onMessageCreated?: ComponentProps<typeof SettlementPanel>['onMessageCreated'];
}
interface Props {
  visibleMessages: DemoMessage[];
  catalog: MessageCatalog;
  display: MessageDisplay;
  comparison: ListComparison;
  settlement: ListSettlement;
  selection: { draftUnits: UnitSelection[]; activeTextSelectId: string | null; lastClickedMessageId: string | null };
  bulkSelection?: BulkMessageSelection;
  cardHandlers: Pick<MessageCardProps, 'onClick' | 'onDoubleClick' | 'onMouseDown' | 'onMouseUp' | 'onContentMouseUp'>;
  scopeMessageId: string;
  joinRecordContext?:{containerId:string;effect:ContainerEffect};
  onJoinFilter: (messageId: string, direction: 'incoming' | 'outgoing') => void;
  onNavigate: (messageId: string) => void;
  onRelatedNavigate?:(messageId:string)=>void;
  relatedEdges?: DemoEdge[];
  onRelatedRelationView?:(messageId:string)=>void;
  standaloneMessageIds?:ReadonlySet<string>;
  highlightedMessageIds?:ReadonlySet<string>;
  pendingMessageIds?: readonly string[];
  showJoinRecords?:boolean;
  onCorrectionNavigate: (messageId: string, switchToList: boolean) => void;
  onCorrectionHistory?: (event:React.MouseEvent,messageId:string)=>void;
  onCorrectionCompare?: (event:React.MouseEvent,messageId:string)=>void;
  renderRelation: (message: DemoMessage) => ReactNode;
  renderContent: (message: DemoMessage) => ReactNode;
}

export default function WorkbenchMessageList(props: Props) {
  const t = useTranslation();
  const perspectiveName = useReadingDisplayContext()?.input.perspective?.username;
  const navigate = useNavigate();
  const { visibleMessages: messagesToRenderFiltered, scopeMessageId, onJoinFilter, cardHandlers,
    onNavigate: handleNavigateToMessage, onCorrectionNavigate: handleNavigateFromCorrectionTemporaryCategory,
    renderRelation: renderRelationContentWithTargets, renderContent: renderMessageContentWithAnchorsForList } = props;
  const { messages, edges, msgMap, relationById, relationTypeByRelMsgId, joinRelationsByTarget, joinRelationsBySource, effectiveJoinRelationIds, summaryCoverageByMessageId, correctionVersions } = props.catalog;
  const { embeddedMessageIds, suppressedRelIds, rejectedContainerIds, overriddenStanceRelIds, readStatusByMessageId, homeMatchIds, homeReasonByMessageId, homeDisplayRoleByMessageId, stakeCounts, correctionFilterTargetId } = props.display;
  const { comparisonReviewed, comparisonTargetId, comparisonRecommendedDisplay, activeStanceByRelMsgId, activeStanceMap } = props.comparison;
  const { draftUnits, activeTextSelectId, lastClickedMessageId } = props.selection;
  // The catalog is unfiltered; one ownership snapshot and its lazy counts serve
  // every mounted row. Never rebuild the index separately for each card.
  const ownership = useMemo(() => props.catalog.containerOwnership ?? createContainerOwnership([...relationById.values()], rejectedContainerIds),
    [props.catalog.containerOwnership, relationById, rejectedContainerIds]);
  const relatedByTarget=useMemo(()=>indexRelatedMessages(messages,rejectedContainerIds),[messages,rejectedContainerIds]);
  const standaloneMessageIds = props.standaloneMessageIds;
  const showJoinRecords=props.showJoinRecords??props.display.joinFilterTargetId!==null;
  const listMessages = useMemo(() => filterMessageListContext(
    messagesToRenderFiltered
      .filter(msg => standaloneMessageIds?.has(msg.id)||msg.kind==='join'||!embeddedMessageIds.has(msg.id)),
    messages, edges, standaloneMessageIds,showJoinRecords,
  ).sort(chronologicalOrder), [messagesToRenderFiltered, messages, edges, embeddedMessageIds, rejectedContainerIds, standaloneMessageIds, showJoinRecords]);
  const { settlementOpenMsgId, settlementOpenType, settlementEntryHighlight, closeSettlement, openSettlement, onMessageCreated } = props.settlement;
  const rowIds = useMemo(() => listMessages.map(message => message.id), [listMessages]);
  const rowMap = useMemo(() => new Map(listMessages.map(message => [message.id, message])), [listMessages]);
  const joinGroups=useMemo(()=>props.joinRecordContext?groupContainerJoinRecords(props.joinRecordContext.containerId,
    rowIds.flatMap(id=>{const record=relationById.get(id);return record?[record]:[];}),props.joinRecordContext.effect):undefined,
  [props.joinRecordContext,rowIds,relationById]);
  const joinEntries=useMemo(()=>new Map([...(joinGroups?.adopted??[]),...(joinGroups?.unadopted??[])].map(entry=>[entry.id,entry])),[joinGroups]);
  const orderedIds = useMemo(() => joinGroups ? [...joinEntries.keys()] : rowIds, [joinGroups, joinEntries, rowIds]);
  const rangeAnchor = useRef<string | null>(null);
  const multiSelect = !!props.bulkSelection;
  const selectedWhole = useMemo(() => {
    const all = new Set<string>(), current = new Set<string>();
    for (const unit of draftUnits) {
      if (!isWholeMessageSelection(unit, unit.messageId)) continue;
      all.add(unit.messageId);
      if (unit.reference?.revision === undefined) current.add(unit.messageId);
    }
    return { all, current };
  }, [draftUnits]);
  useLayoutEffect(() => () => { rangeAnchor.current = null; }, [multiSelect]);
  function selectRow(event: React.MouseEvent, id: string) {
    if (props.bulkSelection) {
      const anchorIndex = event.shiftKey && rangeAnchor.current !== null ? orderedIds.indexOf(rangeAnchor.current) : -1;
      if (anchorIndex >= 0) {
        event.stopPropagation();
        const index = orderedIds.indexOf(id);
        const range = orderedIds.slice(Math.min(index, anchorIndex), Math.max(index, anchorIndex) + 1);
        props.bulkSelection.add(range.map(rowId => rowMap.get(rowId)!));
        return;
      }
      rangeAnchor.current = id;
    }
    cardHandlers.onClick?.(event, id);
  }
  const relatedConnections = useMemo(() => {
    // A list presents relation records as rows. Two endpoint rows alone do
    // not display the connecting relation as a graph edge would.
    const visibleMessageIds = new Set(joinGroups ? joinEntries.keys() : rowIds);
    return deriveCrossCanvasRelations({ edges: props.relatedEdges ?? [], visibleMessageIds, renderedEdges: [] });
  }, [rowIds, joinGroups, joinEntries, props.relatedEdges]);
  const pins = useMemo(() => new Set([lastClickedMessageId, activeTextSelectId, settlementOpenMsgId,
    ...(props.pendingMessageIds ?? [])].filter((id): id is string => !!id)),
    [lastClickedMessageId, activeTextSelectId, settlementOpenMsgId, props.pendingMessageIds]);
  const renderMessage=(id:string)=>{
          const msg = rowMap.get(id)!;
          const isWholeSelected = selectedWhole.all.has(id);
          const isActiveText = activeTextSelectId === msg.id;
          const ballot = isReviewBallot(msg);
          const reviewedTarget = ballot && !msg.restricted ? reviewRecordTarget(msg) : undefined;
          const relType = msg.kind === "relation" || ballot ? msg.relationType??relationTypeByRelMsgId.get(msg.id) : null;
          const isClassification = relType === "classify";
          const isSummary = relType === "summary";
          const isMerge = relType === "merge";
          const isOrganizationMessage = isClassification || isSummary || isMerge;
          const govKind = msg.backendKind;
          const isGovernanceMsg = !isOrganizationMessage && msg.kind !== "relation" && (govKind === "GOVERNANCE" || govKind === "CODE" || govKind === "OPERATIONS");
          const governanceColor = govKind === "GOVERNANCE" ? "var(--ink-f59e0b)" : govKind === "CODE" ? "var(--ink-3b82f6-2)" : "var(--ink-10b981)";
          const memberCounts = isOrganizationMessage || relType === 'arrange' ? ownership.memberCounts(msg.id) : undefined;
          const memberCount = memberCounts?.total;
          const organizationTitle = isOrganizationMessage ? getOrganizationTitle(msg, memberCount) : "";
          const summaryCoverages = summaryCoverageByMessageId.get(msg.id) ?? [];
          const settleTargetId = msg.settlementTargetId;
          const relatedJoinRelations = joinRelationsByTarget.get(msg.id) ?? [];
          const outgoingJoinRelations = joinRelationsBySource.get(msg.id) ?? [];
          const joinRelation = msg.kind === 'join' ? relationById.get(msg.id) : undefined;
          const joinIsEffective = !!joinRelation && effectiveJoinRelationIds.has(joinRelation.id);
          const joinStatus = props.catalog.joinStatusByMessage?.get(msg.id) ?? (joinIsEffective ? 'valid' : 'inactive');
          const joinPresentation = getJoinStatusPresentation(joinStatus, props.catalog.joinEffectSourcesByMessage?.get(msg.id), perspectiveName);
          const joinEntry=joinEntries.get(msg.id);
          const ctx: MessageCardContext = {
            isRelationRecord: ballot || msg.kind === 'join' || msg.kind === 'round' || msg.kind === 'round_result' || (msg.kind === 'relation' && (!isCardMessage(msg) || hasMetadataOnlyContent(msg))),
            isWholeSelected, isActiveText, isOrganizationMessage,
            isClassification: isClassification,
            isSummary: isSummary,
            isMerge: isMerge,
            isGovernanceMsg,
            governanceColor,
            organizationTitle,
            memberCount,
            directMemberCount: memberCounts?.direct,
            relType,
            settlementTargetId: settleTargetId,
            lastClickedMsgId: lastClickedMessageId,
            readStatus: readStatusByMessageId.get(msg.id),
            showReadStamp: false,
            preserveReadingLayout: props.display.preserveReadingLayout,
            homeMatch: homeMatchIds?.has(msg.id),
            homeReason: homeReasonByMessageId?.get(msg.id),
            homeContextRole: homeDisplayRoleByMessageId.get(msg.id),
          };
          const sc = stakeCounts[msg.id];
          const isTruthOpen = settlementOpenMsgId === msg.id && settlementOpenType === 'TRUTH';
          const isValueOpen = settlementOpenMsgId === msg.id && settlementOpenType === 'VALUE';
          const hasCustomContent = isContentKind(msg.kind) && msg.kind !== 'round' && msg.kind !== 'round_result';
          const correctionTargetEdge = msg.relationType === 'correct'
            ? edges.find(edge => edge.relationMessageId === msg.id)
            : undefined;
          const correctionTarget = correctionTargetEdge ? msgMap.get(correctionTargetEdge.to.messageId) : undefined;
          const correctionTargetOriginal = correctionTarget
            ? messages.find(message => message.id === correctionTarget.id) ?? correctionTarget
            : undefined;
          const correctionSourceEdge = correctionTargetEdge && !correctionTargetEdge.from.messageId.startsWith('anon:')
            ? correctionTargetEdge
            : undefined;
          const correctionSource = correctionSourceEdge ? msgMap.get(correctionSourceEdge.from.messageId) : undefined;
          const correctionContent = msg.relationPayload?.correctionAfterContent ?? msg.relationPayload?.correctionContent ?? correctionSource?.content ?? msg.content;
          const correctionBefore = msg.relationPayload?.correctionBeforeContent ?? correctionTargetOriginal?.content ?? '';
          const correctionSelection = correctionTargetEdge?.to.selection;
          const correctionPart = correctionTargetOriginal?.parts?.find(part => part.id === correctionTargetEdge?.to.reference?.partId);
          const correctionField = correctionPart?.type === 'text' ? correctionPart.text : correctionPart?.type === 'code' ? correctionPart.source
            : correctionPart?.type === 'web' ? correctionPart.excerpt || correctionPart.url : correctionBefore;
          const correctionTargetText = correctionSelection?.kind === 'text'
            ? correctionSelection.text || correctionField.slice(correctionSelection.start, correctionSelection.start + correctionSelection.len)
            : correctionField;
          const correctionRange = correctionSelection?.kind === 'text' ? correctionSelection : { start: 0, len: correctionTargetText.length };
          const correctionReplacement = (() => {
            if (typeof msg.relationPayload?.correctionValue === 'string') return msg.relationPayload.correctionValue;
            if (correctionSelection?.kind !== 'text') return correctionContent;
            let start = correctionSelection.start;
            if (correctionPart) for (const part of correctionTargetOriginal?.parts ?? []) {
              if (part.id === correctionPart.id) break;
              if (part.type === 'text' || part.type === 'code' || part.type === 'web')
                start += (part.type === 'text' ? part.text : part.type === 'code' ? part.source : part.excerpt || part.url).length + 1;
            }
            const end = start + correctionSelection.len;
            const prefix = correctionBefore.slice(0, start), suffix = correctionBefore.slice(end);
            return start >= 0 && end <= correctionBefore.length && correctionContent.length >= prefix.length + suffix.length
              && correctionContent.startsWith(prefix) && correctionContent.endsWith(suffix)
              ? correctionContent.slice(start, correctionContent.length - suffix.length)
              : msg.relationPayload?.correctionContent ?? correctionContent;
          })();
          const activeStanceInfo = activeStanceByRelMsgId.get(msg.id);
          const activeTargetStanceInfo = activeStanceMap.get(msg.id);
          const isCurrentComparisonTarget = comparisonReviewed && comparisonTargetId === msg.id;
          const recommendationMatchesUser = isCurrentComparisonTarget && activeTargetStanceInfo
            ? activeTargetStanceInfo.type === comparisonRecommendedDisplay
            : null;

          const correctionRecords = msg.relationType !== 'correct'
            ? edges.filter(edge => edge.relationType === 'correct' && edge.to.messageId === msg.id)
            : [];
          const correctionVersion = msg.relationType === 'correct'
            ? Array.from(correctionVersions.values())
              .flatMap(entry => entry.versions)
              .find(version => version.correctionId === msg.id)
            : undefined;

          return (
            <MessageCard
              relatedMessages={<><RelatedMessages rows={relatedByTarget.get(msg.id)} selectedUnits={draftUnits} onNavigate={props.onRelatedNavigate??handleNavigateToMessage}/>
                <CrossCanvasRelatedMessages groups={relatedConnections.get(msg.id)} messages={msgMap} selectedUnits={draftUnits}
                  highlightedMessageIds={props.highlightedMessageIds} onView={props.onRelatedRelationView??handleNavigateToMessage}/></>}
              selectedUnits={draftUnits}
              key={msg.id} msg={msg} ctx={ctx}
              stakeCounts={sc}
              selectionControl={multiSelect && <input type="checkbox" className="workbench-row-checkbox"
                aria-label={t('选择消息 {0}', msg.id)} checked={selectedWhole.current.has(id)} readOnly
                onMouseDown={event => { event.stopPropagation(); if (event.shiftKey) event.preventDefault(); }}
                onMouseUp={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
                onClick={event => { event.stopPropagation(); selectRow(event, id); }} />}
              onClick={selectRow}
              onDoubleClick={cardHandlers.onDoubleClick}
              onMouseDown={(event, rowId) => {
                if (multiSelect && event.shiftKey && event.button === 0) event.preventDefault();
                cardHandlers.onMouseDown?.(event, rowId);
              }}
              onMouseUp={cardHandlers.onMouseUp}
              onContentMouseUp={cardHandlers.onContentMouseUp}
              headerBetweenIdAuthor={
                <>
                  {ballot&&!msg.restricted&&<span>{msg.author}{msg.spending?.reviewWager!==undefined&&t(' · 押注 {0} 点', msg.spending.reviewWager)}</span>}
                  {reviewedTarget&&<button type="button" title={t('跳转到目标消息 {0}', reviewedTarget.messageId)}
                    style={{fontSize:11,maxWidth:'100%',overflowWrap:'anywhere'}}
                    onClick={event=>{event.stopPropagation();handleNavigateToMessage(reviewedTarget.messageId);}}>{t('目标 {0}', reviewedTarget.messageId)}{reviewedTarget.revision&&t(' · 第 {0} 版', reviewedTarget.revision)}
                  </button>}
                  {activeStanceInfo && activeStanceInfo.targetRelId === comparisonTargetId && comparisonReviewed && (
                    <span style={{ color: recommendationMatchesUser ? 'var(--ink-86efac)' : 'var(--ink-fbbf24)', fontWeight: 600 }}>{t('当前统计结果：{0} · {1}', comparisonRecommendedDisplay === 'disagree' ? t('反对') : t('赞同'), recommendationMatchesUser ? t('与你相同') : t('与你不同'))}</span>
                  )}
                  {!activeStanceInfo && isCurrentComparisonTarget && activeTargetStanceInfo && (
                    <span style={{ color: recommendationMatchesUser ? 'var(--ink-86efac)' : 'var(--ink-fbbf24)', fontWeight: 600 }}>{t('当前统计结果：{0} · {1}', comparisonRecommendedDisplay === 'disagree' ? t('反对') : t('赞同'), recommendationMatchesUser ? t('与你相同') : t('与你不同'))}</span>
                  )}
                  <JoinRecordBadges messageId={msg.id} memberRecords={relatedJoinRelations} containerRecords={outgoingJoinRelations}
                    isContainer={isOrganizationMessage} isEffective={join => effectiveJoinRelationIds.has(join.id)} onOpen={onJoinFilter} compact />
                </>
              }
              headerLabel={msg.kind === 'join' ? (
                <span style={{ color: 'var(--ink-93c5fd)', fontFamily: 'monospace', fontWeight: 600 }}>{msg.id}</span>
              ) : correctionFilterTargetId !== null && msg.relationType === 'correct' ? (
                <span style={{ color: 'var(--ink-fbbf24)', fontWeight: 600 }}>
                  <span
                    role="link"
                    tabIndex={0}
                    onClick={event => { event.stopPropagation(); handleNavigateFromCorrectionTemporaryCategory(msg.id, true); }}
                    onKeyDown={event => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        event.stopPropagation();
                        handleNavigateFromCorrectionTemporaryCategory(msg.id, true);
                      }
                    }}
                    style={{ cursor: 'pointer', textDecoration: 'underline', textUnderlineOffset: 2 }}
                    title={t('跳转到更正消息 {0}', msg.id)}
                  >
                    {msg.id}
                  </span>
                  <MessageDisplayMarker messageId={msg.id} viewTag />
                  <span style={{
                    marginLeft: 5,
                    color: correctionVersion?.valid && !correctionVersion.conflicted ? 'var(--ink-4ade80)' : 'var(--ink-f87171)',
                    textDecoration: 'none',
                  }}>
                    {correctionVersion?.valid && !correctionVersion.conflicted ? t('（有效）') : t('（无效）')}
                  </span>
                </span>
              ) : undefined}
              headerAfterAuthor={correctionRecords.length > 0 ? (
                <span><span role="button" tabIndex={0} style={{ color: 'var(--ink-fbbf24)', fontWeight: 600, cursor:'pointer' }} title={t('双击查看更正记录')}
                  onClick={event=>{event.stopPropagation();props.onCorrectionCompare?.(event,correctionRecords[0].relationMessageId);}} onDoubleClick={event=>{event.stopPropagation();props.onCorrectionHistory?.(event,correctionRecords[0].relationMessageId);}}
                  onKeyDown={event=>{if(event.key==='Enter'){event.stopPropagation();props.onCorrectionCompare?.(event as unknown as React.MouseEvent,correctionRecords[0].relationMessageId);}}}>
                  ✏ {correctionRecords.length}
                </span></span>
              ) : undefined}
              headerLeading={correctionFilterTargetId!==null && msg.relationType==='correct'?<></>:undefined}
              onSettlementTargetClick={(e, id) => { e.stopPropagation(); handleNavigateToMessage(id); }}
              headerExtra={!msg.readerPreview &&
                <MessageSettlementActions messageId={msg.id} counts={sc} fontSize={11}
                  openMessageId={settlementOpenMsgId} openType={settlementOpenType}
                  onTruth={id => isTruthOpen ? closeSettlement() : openSettlement(id, 'TRUTH')}
                  onValue={id => isValueOpen ? closeSettlement() : openSettlement(id, 'VALUE')} />
              }
              badges={
                <>
                  {msg.kind === "join" && joinRelation && (
                    <div style={{ marginBottom: ctx.isRelationRecord ? 0 : 4, order: 1, display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                      <span title={joinPresentation.hint} style={{ fontSize: 10, fontWeight: 600, padding: "1px 6px", borderRadius: 4, background: joinIsEffective ? "var(--surface-rgba-34-197-94-0-15)" : "var(--surface-rgba-239-68-68-0-16)", color: joinIsEffective ? "var(--ink-86efac)" : "var(--ink-fca5a5)", border: `1px solid ${joinIsEffective ? 'var(--line-rgba-34-197-94-0-3)' : 'var(--line-rgba-239-68-68-0-35)'}` }}>
                        {joinPresentation.label}
                      </span>
                    </div>
                  )}
                  {!isOrganizationMessage && msg.kind === "relation" && (relType === 'notify' || suppressedRelIds.has(msg.id) || rejectedContainerIds.has(msg.id) || overriddenStanceRelIds.has(msg.id)) && (
                    <div style={{ marginBottom: ctx.isRelationRecord ? 0 : 4, order: 1, display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                      {relType === 'notify' && (() => {
                        const payload = msg.relationPayload;
                        const notifyUsers = Array.isArray(payload?.notifyUsers) && payload.notifyUsers.length > 0
                          ? payload.notifyUsers
                          : (payload?.notifyUserIds ?? []).map(id => ({ id, username: id }));
                        return notifyUsers.length > 0 ? (
                          <span
                            title={t('通知关系标签')}
                            style={{ fontSize: 10, fontWeight: 600, padding: "1px 6px", borderRadius: 4, background: "var(--surface-rgba-59-130-246-0-18)", color: "var(--ink-93c5fd)", border: "1px solid var(--line-rgba-59-130-246-0-45)", display: "inline-flex", alignItems: "center", gap: 3 }}
                          >
                            {notifyUsers.map((notifyUser, index) => (
                              <React.Fragment key={notifyUser.id}>
                                {index > 0 && t('、')}
                                <span
                                  role="link"
                                  tabIndex={0}
                                  onClick={(event) => { event.stopPropagation(); navigate(`${messageScopePath(scopeMessageId)}?sender=${encodeURIComponent(notifyUser.username)}`); }}
                                  onKeyDown={(event) => {
                                    if (event.key === 'Enter' || event.key === ' ') {
                                      event.preventDefault();
                                      event.stopPropagation();
                                      navigate(`${messageScopePath(scopeMessageId)}?sender=${encodeURIComponent(notifyUser.username)}`);
                                    }
                                  }}
                                  style={{ color: "var(--ink-bfdbfe)", cursor: "pointer", textDecoration: "underline", textUnderlineOffset: 2, fontFamily: "monospace" }}
                                  title={t('在清爽视图中查看 {0} 的消息', notifyUser.username)}
                                >
                                  {notifyUser.id}
                                </span>
                              </React.Fragment>
                            ))}
                            <span>{t('：通知')}</span>
                          </span>
                        ) : null;
                      })()}
                      {suppressedRelIds.has(msg.id) && <span style={{ fontSize: 10, fontWeight: 600, padding: "1px 6px", borderRadius: 4, background: "var(--surface-rgba-239-68-68-0-2)", color: "var(--ink-fca5a5)", border: "1px solid var(--line-rgba-239-68-68-0-35)" }}>{activeTargetStanceInfo?.type === 'disagree' ? t('你已反对 · 点赞同恢复') : t('当前未生效')}</span>}
                      {rejectedContainerIds.has(msg.id) && <span style={{ fontSize: 10, fontWeight: 600, padding: "1px 6px", borderRadius: 4, background: "var(--surface-rgba-251-191-36-0-15)", color: "var(--ink-fbbf24)", border: "1px solid var(--line-rgba-251-191-36-0-3)" }} title={t('社区反对多于赞同，该分类已暂时解散')}>{t('社区已反对 · 双击预览')}</span>}
                      {overriddenStanceRelIds.has(msg.id) && <span style={{ fontSize: 10, fontWeight: 600, padding: "1px 6px", borderRadius: 4, background: "var(--surface-rgba-255-255-255-0-04)", color: "var(--ink-6b7280-2)", border: "1px solid var(--line-rgba-255-255-255-0-1)" }}>{t('已失效')}</span>}
                    </div>
                  )}
                  {summaryCoverages.length > 0 && (
                    <div style={{ marginBottom: ctx.isRelationRecord ? 0 : 6, order: 1, display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {summaryCoverages.map(item => <span key={item.summaryId} style={{ minWidth: 0, maxWidth: "100%", fontSize: 10, fontWeight: 600, padding: "1px 6px", borderRadius: 4, background: "var(--surface-rgba-245-158-11-0-14)", color: "var(--ink-fcd34d)", border: "1px solid var(--line-rgba-245-158-11-0-28)", overflowWrap: 'anywhere' }}>{t('非线性视图由总结「{0}」覆盖', item.title)}</span>)}
                    </div>
                  )}
                </>
              }
              overlays={settlementOpenMsgId === msg.id ? (
                <div data-settlement-panel style={{ position: "absolute", right: 0, top: "100%", zIndex: 100, width: 360, marginTop: 4 }}>
                  {settlementOpenType==='REVIEW'?<ReviewPanel messageId={msg.id} revision={msg.revision}/>:<><SettlementPanel messageId={msg.id} scopeMessageId={scopeMessageId!} highlightRoundId={sessionStorage.getItem('settlementHighlightRound')} entryHighlight={settlementEntryHighlight} onMessageCreated={onMessageCreated} filterSettlementType={settlementOpenType ?? undefined} />
                  <div style={{ marginTop: 4 }}><RoundHistory messageId={msg.id} compact /></div></>}
                </div>
              ) : undefined}
            >
              {msg.kind === 'join' ? (
                <div style={{ color: 'var(--ink-cbd5e1)', fontSize: 12, lineHeight: 1.7, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', order: 1, minWidth: 0 }}>
                  <span>{t('目标 ID：')}</span>
                  {(msg.joinInfo?.targetIds ?? []).length > 0 ? msg.joinInfo!.targetIds.map(targetId => {
                    const target=joinEntry?.targets.find(target=>target.id===targetId);
                    return <span key={targetId} data-join-target={targetId} style={{display:'inline-flex',alignItems:'center',gap:4,maxWidth:'100%',flexWrap:'wrap',fontSize:12}}>
                    <JoinEndpointType messageId={targetId} messages={msgMap}/>
                    <button
                      type="button"
                      onClick={event => { event.stopPropagation(); handleNavigateToMessage(targetId); }}
                      style={{ fontSize: 11, padding: '1px 6px', borderRadius: 4, border: '1px solid var(--line-rgba-59-130-246-0-45)', background: 'var(--surface-rgba-59-130-246-0-16)', color: 'var(--ink-93c5fd)', cursor: 'pointer', fontFamily: 'monospace' }}
                      title={t('跳转到目标消息 {0}', targetId)}
                    >{targetId}</button>
                    {targetId===props.display.joinFilterTargetId&&<span data-join-target-self={targetId} style={{fontSize:10,color:'var(--ink-9ca3af)',whiteSpace:'nowrap'}}>{t('（自身）')}</span>}
                    {target&&<span data-join-target-location={target.location} data-join-target-adopted={target.adopted?'true':'false'}
                      style={{fontSize:10,padding:'0 5px',borderRadius:3,background:target.location==='outside'?'var(--surface-rgba-245-158-11-0-14)':target.location==='nested'?'var(--surface-rgba-59-130-246-0-14)':'var(--surface-rgba-148-163-184-0-12)',
                        color:target.location==='outside'?'var(--ink-fbbf24)':target.location==='nested'?'var(--ink-bfdbfe)':'var(--ink-94a3b8)',fontWeight:target.location==='outside'?600:undefined}}>
                      {JOIN_TARGET_LOCATION_LABELS[target.location]}{joinEntry?.adopted&&!target.adopted?t(' · 此目标未采用'):''}
                    </span>}
                    </span>;
                  }) : <span>{t('无')}</span>}
                  {msg.joinInfo?.containerId ? (
                    <><JoinEndpointType messageId={msg.joinInfo.containerId} messages={msgMap} containerType={msg.joinInfo.containerType} containerLabel/><button
                      type="button"
                      onClick={event => { event.stopPropagation(); handleNavigateToMessage(msg.joinInfo!.containerId); }}
                      style={{ fontSize: 11, padding: '1px 6px', borderRadius: 4, border: '1px solid var(--line-rgba-16-185-129-0-45)', background: 'var(--surface-rgba-16-185-129-0-16)', color: 'var(--ink-a7f3d0)', cursor: 'pointer', fontFamily: 'monospace' }}
                      title={t('跳转到容器消息 {0}', msg.joinInfo.containerId)}
                    >{msg.joinInfo.containerId}</button></>
                  ) : <span>{t('无')}</span>}
                </div>
              ) : msg.relationType === 'correct' ? (
                <div style={{ display: 'contents' }}>
                  <div style={{ fontSize: 12, color: 'var(--ink-fbbf24)', order: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{t('目标：')}{correctionTarget && (
                      <button
                        type="button"
                        onClick={event => { event.stopPropagation(); handleNavigateFromCorrectionTemporaryCategory(correctionTarget.id, false); }}
                        style={{ marginLeft: 6, padding: '2px 7px', borderRadius: 999, border: '1px solid var(--line-rgba-96-165-250-0-5)', background: 'var(--surface-rgba-59-130-246-0-16)', color: 'var(--ink-93c5fd)', cursor: 'pointer', fontSize: 11, maxWidth: '100%', overflowWrap: 'anywhere' }}
                        title={t('跳转到目标消息 {0}', correctionTarget.id)}
                      >
                        {correctionTarget.id}
                      </button>
                    )}
                  </div>
                  <div style={{ borderLeft: '3px solid var(--line-0d9488)', background: 'var(--surface-rgba-13-148-136-0-12)', padding: '6px 8px', order: 3, flexBasis: '100%', minWidth: 0, fontSize: 12 }}>
                    {msg.relationPayload?.correctionKind === 'WIDTH' ? <div style={{color:'var(--ink-5eead4)'}}>{t('宽度调整 · {0} px', msg.relationPayload.correctionWidth)}</div> : <>
                    <div style={{ fontSize: 11, color: 'var(--ink-5eead4)', marginBottom: 3 }}>{t('修正文字')} · start={correctionRange.start} len={correctionRange.len}</div>
                    <div style={{ whiteSpace: 'pre-wrap', color: 'var(--ink-fca5a5)' }}>
                      {correctionDisplayText(correctionSummaryFields(correctionTargetText, correctionReplacement))}
                    </div>
                    </>}
                  </div>
                </div>
              ) : msg.kind === 'round' || msg.kind === 'round_result' ? renderSettlementContentWithTarget({ handleNavigateToMessage }, msg)
                : ballot ? null : msg.kind === 'relation' ? renderRelationContentWithTargets(msg)
                : hasCustomContent ? renderMessageContentWithAnchorsForList(msg) : undefined}
            </MessageCard>
          );
        };
  if(joinGroups)return <div data-container-join-records={props.joinRecordContext!.containerId} style={{display:'grid',gap:16}}>
    {([{key:'adopted',label:t('当前采用'),entries:joinGroups.adopted},{key:'unadopted',label:t('未采用'),entries:joinGroups.unadopted}] as const).map(group=><section key={group.key}
      aria-label={t('{0}的被加入记录', group.label)} data-join-record-group={group.key}>
      <h3 style={{fontSize:13,fontWeight:600,margin:'0 0 8px',padding:'5px 8px',borderLeft:`3px solid ${group.key==='adopted'?'var(--line-34d399)':'var(--line-94a3b8)'}`,color:group.key==='adopted'?'var(--ink-a7f3d0)':'var(--ink-cbd5e1)',background:'var(--surface-1b2430)'}}>{t('{0}（{1} 条）', group.label, group.entries.length)}</h3>
      {group.entries.length?<VirtualMessageList ids={group.entries.map(entry=>entry.id)} pinned={pins}>{renderMessage}</VirtualMessageList>
        :<div style={{padding:'4px 8px',fontSize:12,color:'var(--ink-94a3b8)'}}>{t('暂无{0}的被加入记录。', group.label)}</div>}
    </section>)}
  </div>;
  return <VirtualMessageList ids={rowIds} pinned={pins}>{renderMessage}</VirtualMessageList>;
}
