import { useTranslation } from '../i18n/useTranslation';
import { comparisonChanges } from '../pages/workbench/projections/comparisonChanges';
import DiscussionReplies from './DiscussionReplies';
import { focusComparisonDifference } from '../pages/workbench/projections/comparisonFocus';
import { useEffect } from 'react';
import { annotationAtReference, oppositeAnnotation } from '@gonglun/core';
import { stakeAppearanceAttributes, groupStakeAppearanceAttributes } from '../utils/stakeAppearance';
import StakeTierBadge, { SkinOrnament } from '../theme/StakeTierBadge';
import ThemeIcon, { ThemeLabel } from '../theme/ThemeIcon';
import SettlementMessageContent from './SettlementMessageContent';
import { isSettlementRecord } from '../utils/modelBridge';
import { FrameSkin } from '../theme/GraphSkin';
import DirectedEdgeVisual, { directedEdgeColor } from './graph/DirectedEdgeVisual';
import { useGraphOverlays } from '../hooks/useGraphOverlays';
import type { ReviewVoteDecorationProps } from '../utils/reviewRecords';
import { ReviewVoteBadge, ReviewVoteLoadStatus } from './ReviewVoteDecoration';
import { projectGraphScene, manualDiscussionTargets } from '../utils/graphProjection';
import { discussionBranchKey, projectDiscussionBranches, revealDiscussionBranches, type DiscussionOwnership } from '../pages/workbench/model/discussionBranches';
import { projectStanceLayoutEdges } from '../utils/stanceLayout';
import { isDiscussionType } from '../utils/discussionTypes';
import DiscussionRegions from './graph/DiscussionRegions';
import DiscussionTerrainCanvas from './graph/DiscussionTerrainCanvas';
import { BranchReadingGuide, BranchShareBadge, type BranchGuideControls } from './graph/BranchReadingGuide';
import { buildBranchReading } from '../utils/branchReading';
import type { DiscussionTerrainMode } from './graph/DiscussionTerrainLayer';
import DiscussionSummaries from './graph/DiscussionSummaries';
import { summarizeDiscussionEdges } from '../utils/discussionSummaries';
import { GRAPH_EDGE_PATH_LAYER, GRAPH_EDGE_LABEL_LAYER } from '../utils/graphPresentationGeometry';
import { computeDiscussionRegionTextStats } from '../utils/discussionRegionStats';
import type { DiscussionRegionGeometry } from '../utils/discussionLayout';
import { DISCUSSION_REGION_FOOTER } from '../utils/discussionLayout';
import {projectFrameViewports,createFrameClipResolver,frameConnectionVisible,type FrameScroll,type GraphFrameViewState} from '../utils/frameViewports';
import {useAvailableFrameWidth} from '../hooks/useAvailableFrameWidth';
import {computeSceneLayout,type FrameViewSize} from '../utils/frameLayout';
import {FrameViewportTools,FrameViewportScrollbars,clipFrameScene} from './graph/FrameViewport';
import { GRAPH_CARD_LAYER, GRAPH_SELECTED_CARD_LAYER, unionLayoutRects, getGroupHeaderHeight, getGroupHeaderRect, getMergeCardHeaderRect, getEdgeDecorationLeft, getDecorationColumnWidth, getAnnotationPlacement, GROUP_HEADER_HEIGHT, DEC_W, DEC_H, DEC_GAP, DEC_RIGHT_GAP, DEC_RIGHT_TOP, DEC_ICON_W, EDGE_HINT_W, EDGE_LABEL_HINT_GAP, TAG_H, TAG_MIN_W, TAG_V_GAP, TAG_HIT_PAD, TAG_HIT_PAD_X, FRAME_RADIUS, GROUP_FRAME_STROKE, SHOW_SELECTED_ACTUAL_RECTS, INLINE_BADGE_COLOR } from '../utils/graphPresentationGeometry';
import { unitEquals, selectionIsText, extractTextTargetsForMessage, buildAnnoTree, renderAnnoNodes } from '../utils/graphTextSelection';
import React, { useCallback, useContext, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CardWidthContext, CardWidthHandle } from './graph/CardWidthContext';
import { effectiveCardWidths } from '../utils/cardWidth';
import JoinEndpointType from './JoinEndpointType';
import ViewTargetCorners from './ViewTargetCorners';
import { useCardHeaderWidths } from '../hooks/useCardHeaderWidths';
import type { CorrectionVersion, DemoMessage, DemoEdge, UnitSelection } from '../utils/modelBridge';
import { getJoinStatusPresentation, type JoinStatus } from '../pages/workbench/model/membership';
import type { JoinEffectSource } from '../pages/workbench/model/joinDisplay';
import { computeCorrectionVersions, isCardMessage } from '../utils/modelBridge';
import { useSceneComputation } from '../hooks/useSceneComputation';
import { useCardMeasurements } from '../hooks/useCardMeasurements';
import { useVirtualMessageMounts, type VirtualMessageRevealDetail } from '../hooks/useVirtualMessageMounts';
import { intersectsViewport } from '../hooks/useCanvasViewport';
import { createMessageJumpGroups, registerMessageJumpGroups } from '../utils/messageJumpDisplay';
import { displayBody, getMessageProminence, getMessageTypeLabel, getOrganizationTitle, hasMetadataOnlyContent, isBodyCorrection, needsSeparateStanceCard } from '../utils/messageDisplay';
import { activateMessageFromKeyboard } from '../utils/messageKeyboard';
import MessageTextPart from './MessageTextPart';
import {FoldButton} from './ReadingFold';
import MessageBody from './MessageBody';
import GitCommentHistory from './GitCommentHistory';
import { ReadingTextLinksContext } from './ReadingTextLinksContext';
import { renderReadingTextLinks } from './ReadingTextLinks';
import { describeUnit } from '../utils/selectionLabel';
import { PART_SELECTION_EVENT, isWholeMessageSelection } from '../utils/messageElementSelection';
import MessageElement from './MessageElement';
import MessageCardSelfStake from './MessageCardSelfStake';
import { SpeakerTitle } from './SpeakerTitle';
import { WorkbenchInvitation } from './WorkbenchInvitations';
import MessageTypeDetails from './MessageTypeDetails';
import MessageMemberCount from './MessageMemberCount';
import type { ContainerOwnership } from '../pages/workbench/model/ownership';
import ClassificationCard from './graph/ClassificationCard';
import GraphBoxSelection, { type SelectableCard } from './graph/GraphBoxSelection';
import type { BulkMessageSelection } from '../pages/workbench/useBulkMessageSelection';
import { COMPACT_FRAME_HEADER_HEIGHT } from '../utils/layout';
import OrganizationFrameHeader from './graph/OrganizationFrameHeader';
import HomeFilterBadge from './HomeFilterBadge';
import { MessageDisplayMarker, MessageDisplayHintsScope, PerspectiveNote, useReadingDisplayContext } from './MessageDisplayHints';
import MessageSettlementActions from './MessageSettlementActions';
import SettlementPanel from './SettlementPanel';
import ReviewPanel from './ReviewPanel';
import RoundHistory from './RoundHistory';
import RelatedMessages from './RelatedMessages';
import CrossCanvasRelatedMessages from './CrossCanvasRelatedMessages';
import { deriveCrossCanvasRelations, filterCrossCanvasRelations, type CrossCanvasRelationGroups } from '../utils/crossCanvasRelations';
import JoinRecordBadges from './JoinRecordBadges';
import ComparisonPane from './ComparisonPane';
import WorkbenchScrollViewport from './WorkbenchScrollViewport';
import { comparisonNavigationTarget, navigateComparisonPane } from '../pages/workbench/actions/comparisonNavigation';
import type { MessagePulse } from '../pages/workbench/actions/scrollNavigation';
import { MessageJumpOverlay } from './PopupOverlay';
import {indexRelatedMessages,isRejectedRelation,hiddenInactiveRelationIds} from '../utils/relatedMessages';
import { CARD_W, GRID_LEFT, CANVAS_BOTTOM_PAD, CANVAS_RIGHT_PAD, FRAME_PAD, MERGE_CARD_H, ORGANIZATION_CARD_W } from '../utils/layout';
import { getPresentationSpec, type Relation } from '../types';
import { noteWorkbenchDrawingProgress, reportWorkbenchDrawingDuration } from '../utils/workbenchActivity';
import { useWorkbenchDrawingCommit, useWorkbenchDrawingTask } from '../context/WorkbenchDrawingContext';

// ========================= Layout types =========================

type LayoutBox = { x: number; y: number; width: number; height: number };
export type Rect = { x: number; y: number; width: number; height: number };



export interface GraphViewProps extends ReviewVoteDecorationProps {
  terrainMode?: DiscussionTerrainMode;
  terrainInterval?: 'auto' | 1;
  terrainReplay?: number;
  branchGuide?: BranchGuideControls;
  /** Default to full-size frames; local controls may restore bounded views. */
  expandAllFrames?: boolean;
  /** Counts come from the complete effective membership snapshot, not visible edges. */
  getMemberCounts?: ContainerOwnership['memberCounts'];
  discussionView?: { mode: 'graph' | 'discussion'; collapsed: readonly string[] };
  onDiscussionViewChange?: (value: { mode: 'graph' | 'discussion'; collapsed: readonly string[] }) => void;
  onDiscussionBranchCollapse?: (targetId: string) => void;
  pendingMessageIds?: readonly string[];
  decorationExpansion?: {requestId:number;messageIds:readonly string[]};
  highlightedMessageIds?: ReadonlySet<string>;
  /** Locator marks do not change the user's decoration expansion choices. */
  locatedMessageIds?: ReadonlySet<string>;
  frameViewStateRef?: React.MutableRefObject<GraphFrameViewState>;
  frameViewRestoreKey?: number;
  messages: DemoMessage[];
  correctionVersions?: ReadonlyMap<string, { current?: CorrectionVersion; versions: CorrectionVersion[] }>;
  cardWidths?: Record<string, number>;
  comparisonAgreeCardWidths?: GraphViewProps['cardWidths'];
  comparisonDisagreeCardWidths?: GraphViewProps['cardWidths'];
  comparisonAgreeCorrectionVersions?: GraphViewProps['correctionVersions'];
  comparisonDisagreeCorrectionVersions?: GraphViewProps['correctionVersions'];
  visibleMessageIds?: ReadonlySet<string>;
  visibleEdgeIds?: ReadonlySet<string>;
  structureOrder?: string[];
  localAgreeCounts?: ReadonlyMap<string, number>;
  relatedMessages?:DemoMessage[];
  relatedEdges?:DemoEdge[];
  onRelatedRelationView?:(id:string)=>void;
  standaloneMessageIds?:ReadonlySet<string>;
  forceCardMessageIds?:ReadonlySet<string>;
  rejectedContainerIds?:ReadonlySet<string>;
  rejectedRelationIds?:ReadonlySet<string>;
  onRelatedMessageNavigate?:(id:string)=>void;
  edges: DemoEdge[];
  homeMatchIds?: Set<string>;
  homeReasonByMessageId?: Map<string,string>;
  homeContextRoleByMessageId?: Map<string, 'source' | 'target' | 'source-target'>;
  invalidCorrectionIds?: Set<string>;
  draftUnits: UnitSelection[];
  bulkSelection?: BulkMessageSelection;
  activeTextSelectId: string | null;
  showJoinRecords?: boolean;
  lastClickedMessageId: string | null;
  onMessageClick: (e: React.MouseEvent, messageId: string) => void;
  onMessageDoubleClick: (e: React.MouseEvent, messageId: string) => void;
  onTextMouseUp: (e: React.MouseEvent, messageId: string) => void;
  onEdgeLabelSingleClick: (e: React.MouseEvent, relationMessageId: string, edgeId: string) => void;
  onEdgeLabelDoubleClick: (e: React.MouseEvent, relationMessageId: string) => void;
  onFragmentAnchorClick: (messageId: string, start: number, len: number, text: string) => void;
  isFragmentSelected: (messageId: string, start: number, len: number, text: string) => boolean;
  onCanvasBlankClick?: () => void;
  onMessageMouseDown?: (e: React.MouseEvent, messageId: string) => void;
  onMessageMouseUp?: (e: React.MouseEvent, messageId: string) => void;
  /** Click on the icon area of a decoration badge — quick send empty agree/disagree */
  onDecorationIconClick?: (messageId: string, kind: "agree" | "disagree") => void;
  /** Click on the body (non-icon area) of a decoration badge — toggles selection */
  onDecorationBodyClick?: (e: React.MouseEvent, messageId: string, kind: "agree" | "disagree") => void;
  /** Double-click on a decoration badge — shows sender info popup */
  onDecorationDoubleClick?: (e: React.MouseEvent, messageId: string, kind: "agree" | "disagree") => void;
  /** Which decoration badges are currently selected: keys are `${messageId}::agree` / `${messageId}::disagree` */
  selectedDecorations?: Set<string>;
  /** Click on an aggregated tag badge — toggles selection of all relation messages in the group */
  onTagBodyClick?: (e: React.MouseEvent, messageId: string, tagLabel: string, relMsgIds: string[]) => void;
  /** Double-click on a tag badge — shows details popup */
  onTagDoubleClick?: (e: React.MouseEvent, messageId: string, tagLabel: string, relMsgIds: string[]) => void;
  /**
   * Single-click on a group frame border (frame-group: CLASSIFY/MERGE) — selects the relation
   * or opens "add message to group" UI.  Falls back to onMessageClick if not provided.
   */
  onGroupFrameClick?: (e: React.MouseEvent, relMsgId: string) => void;
  /**
   * Double-click on a group frame border (frame-group: CLASSIFY/MERGE) — expands the classification view
   * for this group, or shows group details.  Falls back to onMessageDoubleClick if not provided.
   */
  onGroupFrameDoubleClick?: (e: React.MouseEvent, relMsgId: string) => void;
  onFrameHeaderDoubleClick?: (e: React.MouseEvent, relMsgId: string) => void;
  /** False when double-click selects correction text instead of entering a container. */
  containerEntryEnabled?: boolean;
  /**
   * Single-click on an inline badge (RECOMMEND / ARCHIVE) — selects the relation message.
   * Falls back to onMessageClick if not provided.
   */
  onInlineBadgeClick?: (e: React.MouseEvent, relMsgId: string) => void;
  /**
   * Double-click on an inline badge (RECOMMEND / ARCHIVE) — shows operation details
   * (who operated, when, etc.).  Falls back to onMessageDoubleClick if not provided.
   */
  onInlineBadgeDoubleClick?: (e: React.MouseEvent, relMsgId: string, detail?: { relMsgIds?: string[]; subDetails?: Array<{subType:string;customLabel?:string;count:number}> }) => void;
  /** Optional message IDs to hide from card rendering while keeping layout/frame computation. */
  hideMessageIds?: Set<string>;
  /** In trace mode, these CLASSIFY/SUMMARY IDs render as frames instead of cards. */
  traceExpandedFrameIds?: Set<string>;
  /** Membership paths opened by comparison, independently of trace navigation. */
  expandedFrameIds?: ReadonlySet<string>;
  /** Directly traced CLASSIFY/SUMMARY IDs use exclusive card/frame rendering. */
  traceFrameIds?: Set<string>;
  /** Render two aligned comparison projections using the same graph layout. */
  comparisonPair?: boolean;
  comparisonSingle?: boolean;
  comparisonScopeHeader?: React.ReactNode;
  comparisonTargetId?: string | null;
  excludedStanceEdges?: ReadonlySet<string>;
  comparisonDisplay?: 'agree' | 'disagree';
  comparisonRecommendedDisplay?: 'agree' | 'disagree';
  comparisonAgreeMessages?: DemoMessage[];
  comparisonAgreeContext?: Pick<GraphViewProps,'relatedMessages'|'relatedEdges'|'rejectedContainerIds'|'rejectedRelationIds'|'joinStatusByMessage'|'joinEffectSourcesByMessage'|'crossCanvasRelations'|'getMemberCounts'|'expandedFrameIds'>;
  comparisonAgreeEdges?: DemoEdge[];
  comparisonAgreeHideMessageIds?: Set<string>;
  comparisonDisagreeMessages?: DemoMessage[];
  comparisonDisagreeContext?: Pick<GraphViewProps,'relatedMessages'|'relatedEdges'|'rejectedContainerIds'|'rejectedRelationIds'|'joinStatusByMessage'|'joinEffectSourcesByMessage'|'crossCanvasRelations'|'getMemberCounts'|'expandedFrameIds'>;
  comparisonDisagreeEdges?: DemoEdge[];
  comparisonDisagreeHideMessageIds?: Set<string>;
  comparisonAgreeSuppressedRelIds?: Set<string>;
  comparisonDisagreeSuppressedRelIds?: Set<string>;
  comparisonSuppressedRelIds?: Set<string>;
  autoCenterMessageId?: string | null;
  /** Phase 2: stake counts per message (truth/value split) for display on cards */
  stakeCounts?: Record<string, { truth: { pro: number; con: number }; value: { pro: number; con: number } }>;
  /** Phase 3: callback when ⚖️ truth settlement toggle is clicked */
  onSettlementToggleTruth?: (messageId: string) => void;
  /** Phase 3: callback when 💎 value settlement toggle is clicked */
  onSettlementToggleValue?: (messageId: string) => void;
  /** Classification ID for SettlementPanel message creation */
  scopeMessageId?: string;
  /** Phase 3: currently open settlement message ID (for active state styling) */
  settlementOpenMsgId?: string | null;
  /** Phase 3: currently open settlement type (TRUTH or VALUE) */
  settlementOpenType?: 'TRUTH' | 'VALUE' | 'REVIEW' | null;
  onSettlementMessageCreated?: (m: { id: string; content: string; createdAt: string; author: string; kind: string }) => void;
  /** Phase 5: Stance path highlight — { stanceMsgId, evidenceMsgIds } */
  stanceHighlight?: { stanceMsgId: string; evidenceMsgIds: string[] } | null;
  /** Phase 5: Settlement entry highlight filter for SettlementPanel */
  settlementEntryHighlight?: { side?: 'PRO' | 'CON'; vote?: 'TRUE' | 'FALSE'; username?: string } | null;
  /** Cross-canvas directed relations grouped by direction and message type. */
  crossCanvasRelations?: Map<string, CrossCanvasRelationGroups>;
  /** 点击加入消息标签；incoming 查看消息的“加入”，outgoing 查看容器的“被加入” */
  onNavigateToMessage?: (messageId: string) => void;
  /** JOIN records grouped by their target message, used by the target filter badge. */
  joinRelationsByTarget?: Map<string, Relation[]>;
  /** JOIN records emitted by each container. */
  joinRelationsBySource?: Map<string, Relation[]>;
  joinFilterTargetId?: string | null;
  onJoinFilterClick?: (messageId: string, direction: 'incoming' | 'outgoing') => void;
  joinStatusByMessage?: Map<string, JoinStatus>;
  joinEffectSourcesByMessage?: ReadonlyMap<string, ReadonlySet<JoinEffectSource>>;
}

const EMPTY_COMPARISON_SUPPRESSED_REL_IDS = new Set<string>();
const EMPTY_SCENE_LAYOUT = { layout: {} as Record<string, LayoutBox>, frameRects: {} as Record<string, LayoutBox>, frameContentRects:{} as Record<string,LayoutBox>, frameViewportSizes:{} as Record<string,FrameViewSize>, colOf: {} as Record<string, number>, canvasHeight: 0, fullFrameIds: [] as string[], discussionRegions: [] as DiscussionRegionGeometry[], hiddenAtomIds: [] as string[], discussionParents: {} as Record<string,string>, discussionOwnerRegions: {} as Record<string,string>, discussionRelationTypes: {} as Record<string,string> };

const COMPARISON_CANVAS_EXTRA_RIGHT_PAD = 96;

function ComparisonGraphPair(props: GraphViewProps) {
  const t = useTranslation();
  const subject=(props.relatedMessages??props.messages).find(message=>message.id===props.comparisonTargetId);
  const annotation=subject&&annotationAtReference(subject,{messageId:subject.id});
  const inverse=annotation&&oppositeAnnotation(annotation);
  const annotationLabel=(action:NonNullable<typeof annotation>)=>t('{0}{1}生效', ({recommend:t('推荐'),archive:t('冷藏'),read:t('已阅'),unread:t('未阅'),follow:t('关注'),block:t('拉黑')} as Record<string,string>)[action.relation]??action.relation, action.payload.subType==='NO'?t('（否）'):action.payload.subType==='YES'?t('（是）'):'');
  const changes = useMemo(() => comparisonChanges(
    {messages:props.comparisonAgreeMessages??props.messages,edges:props.comparisonAgreeEdges??props.edges,widths:props.comparisonAgreeCardWidths},
    {messages:props.comparisonDisagreeMessages??props.messages,edges:props.comparisonDisagreeEdges??props.edges,widths:props.comparisonDisagreeCardWidths}),
    [props.comparisonAgreeMessages,props.comparisonDisagreeMessages,props.comparisonAgreeEdges,props.comparisonDisagreeEdges,props.comparisonAgreeCardWidths,props.comparisonDisagreeCardWidths,props.messages,props.edges]);
  const [changeIndex,setChangeIndex] = useState(0);
  const [focusOnly,setFocusOnly] = useState(true);
  const focusedChange = changes[Math.min(changeIndex,Math.max(0,changes.length-1))];
  useEffect(()=>{setChangeIndex(0);setFocusOnly(true);},[props.comparisonTargetId]);
  const startPositioning = useWorkbenchDrawingTask('positioning', true);
  const pairRef = useRef<HTMLDivElement | null>(null);
  const agreeViewportRef = useRef<HTMLDivElement | null>(null);
  const disagreeViewportRef = useRef<HTMLDivElement | null>(null);
  const [agreePulse, setAgreePulse] = useState<MessagePulse | null>(null);
  const [disagreePulse, setDisagreePulse] = useState<MessagePulse | null>(null);
  const splitDragRef = useRef<{ startX: number; startAgreeRatio: number } | null>(null);
  const [agreeRatio, setAgreeRatio] = useState(0.5);

  useLayoutEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      const drag = splitDragRef.current;
      const pair = pairRef.current;
      if (!drag || !pair) return;
      const pairWidth = pair.getBoundingClientRect().width;
      const availableWidth = Math.max(1, pairWidth - 10 - 16);
      const nextRatio = (drag.startAgreeRatio * availableWidth + event.clientX - drag.startX) / availableWidth;
      setAgreeRatio(Math.max(0.25, Math.min(0.75, nextRatio)));
    };
    const handlePointerUp = () => { splitDragRef.current = null; };
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  const handleSplitPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    splitDragRef.current = { startX: event.clientX, startAgreeRatio: agreeRatio };
  };

  const targetId = focusedChange?.id ?? props.autoCenterMessageId;
  const agreeMessages = props.comparisonAgreeMessages ?? props.messages;
  const disagreeMessages = props.comparisonDisagreeMessages ?? props.messages;
  const agreeEdges = props.comparisonAgreeEdges ?? props.edges;
  const disagreeEdges = props.comparisonDisagreeEdges ?? props.edges;
  const agreeHiddenIds = useMemo(() => new Set([...(props.comparisonAgreeMessages ? props.comparisonAgreeHideMessageIds : props.hideMessageIds) ?? [],
    ...hiddenInactiveRelationIds(agreeMessages, props.comparisonAgreeSuppressedRelIds ?? EMPTY_COMPARISON_SUPPRESSED_REL_IDS)]),
    [agreeMessages, props.comparisonAgreeMessages, props.comparisonAgreeHideMessageIds, props.hideMessageIds, props.comparisonAgreeSuppressedRelIds]);
  const disagreeHiddenIds = useMemo(() => new Set([...(props.comparisonDisagreeMessages ? props.comparisonDisagreeHideMessageIds : props.hideMessageIds) ?? [],
    ...hiddenInactiveRelationIds(disagreeMessages, props.comparisonDisagreeSuppressedRelIds ?? EMPTY_COMPARISON_SUPPRESSED_REL_IDS)]),
    [disagreeMessages, props.comparisonDisagreeMessages, props.comparisonDisagreeHideMessageIds, props.hideMessageIds, props.comparisonDisagreeSuppressedRelIds]);
  const focusTargets = useMemo(() => targetId ? {
    agree: comparisonNavigationTarget(targetId, agreeMessages, [...agreeEdges, ...disagreeEdges], agreeHiddenIds),
    disagree: comparisonNavigationTarget(targetId, disagreeMessages, [...disagreeEdges, ...agreeEdges], disagreeHiddenIds),
  } : null, [targetId, agreeMessages, disagreeMessages, agreeEdges, disagreeEdges, agreeHiddenIds, disagreeHiddenIds]);
  const displayPair = useMemo(() => {
    const pair = { agree: { messages: agreeMessages, edges: agreeEdges }, disagree: { messages: disagreeMessages, edges: disagreeEdges } };
    return focusOnly && targetId ? focusComparisonDifference(pair, targetId,
      [focusTargets?.agree.id, focusTargets?.disagree.id].filter((id): id is string => !!id)) : pair;
  }, [focusOnly, targetId, agreeMessages, disagreeMessages, agreeEdges, disagreeEdges, focusTargets?.agree.id, focusTargets?.disagree.id]);
  const sideEdges = useRef({ agree: displayPair.agree.edges, disagree: displayPair.disagree.edges });
  sideEdges.current = { agree: displayPair.agree.edges, disagree: displayPair.disagree.edges };
  useLayoutEffect(() => {
    if (!targetId || !focusTargets) return;
    const cleanups = (['agree', 'disagree'] as const).flatMap(side => {
      const viewport = side === 'agree' ? agreeViewportRef.current : disagreeViewportRef.current;
      const focus = focusTargets[side];
      return viewport ? [navigateComparisonPane(viewport, focus.id ?? targetId, sideEdges.current[side], startPositioning, !focus.id,
        side === 'agree' ? setAgreePulse : setDisagreePulse)] : [];
    });
    return () => cleanups.forEach(cleanup => cleanup());
    // A resize or incidental render must not undo the user's manual scrolling.
    // Restart only when the reviewed message or either semantic destination changes.
  }, [props.comparisonTargetId, targetId, focusOnly, focusTargets?.agree.id, focusTargets?.disagree.id, startPositioning]);

  const viewportStyle: React.CSSProperties = {
    flex: '0 0 auto', minWidth: 0, overflowX: 'auto', overflowY: 'auto',
  };

  return (
    <div ref={pairRef} data-comparison-pair="true" style={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: 8, width: '100%', minHeight: '100%' }}>
      {agreePulse && <MessageJumpOverlay messageId={agreePulse.messageId} targetElement={agreePulse.element} targetRect={agreePulse.rect}
        viewportElement={agreeViewportRef.current ?? undefined} hint={focusTargets?.agree.missing ? t('此侧不显示该消息') : t('已定位当前差异')} />}
      {disagreePulse && <MessageJumpOverlay messageId={disagreePulse.messageId} targetElement={disagreePulse.element} targetRect={disagreePulse.rect}
        viewportElement={disagreeViewportRef.current ?? undefined} hint={focusTargets?.disagree.missing ? t('此侧不显示该消息') : t('已定位当前差异')} />}
      <div className="comparison-difference-toolbar" aria-label={t('受影响消息')}>
        <span className="comparison-difference-count">{changes.length ? t('差异 {0}／{1}', Math.min(changeIndex+1,changes.length), changes.length) : t('当前条件下无显示差异')}</span>
        <span className="comparison-difference-hint">{focusOnly?t('当前消息及必要关联'):t('仅显示相关消息')}</span>
        <button type="button" aria-label={t('只看当前差异')} aria-pressed={focusOnly} disabled={!changes.length} onClick={()=>setFocusOnly(value=>!value)}
          title={t('保留当前差异、发生变化的成员及两侧归属框架；再次点击恢复全部相关消息')}>{t('只看当前差异：{0}', focusOnly?t('已开启'):t('已关闭'))}</button>
        <button type="button" disabled={!changeIndex} onClick={()=>setChangeIndex(index=>index-1)}>{t('上一个差异')}</button>
        <button type="button" disabled={changeIndex>=changes.length-1} onClick={()=>setChangeIndex(index=>index+1)}>{t('下一个差异')}</button>
        {changes.length>0&&<select aria-label={t('选择受影响消息')} value={focusedChange?.id} onChange={event=>setChangeIndex(changes.findIndex(change=>change.id===event.target.value))}>
          {changes.map(change=><option key={change.id} value={change.id}>{t('【{0}】', getMessageTypeLabel(change.message))}{change.id} · {change.reasons.map(reason => t(reason)).join(t('、'))} · {displayBody(change.message).slice(0,40)}</option>)}
        </select>}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: `${agreeRatio}fr 10px ${1 - agreeRatio}fr`, gap: 8, alignItems: 'stretch' }}>
      <ComparisonPane side="agree" label={annotation&&inverse?annotationLabel(annotation):undefined} recommended={props.comparisonRecommendedDisplay === 'agree'}>
        {focusedChange&&<div style={{padding:6,fontSize:12}}>{focusedChange.id} · {focusedChange.reasons.map(reason => t(reason)).join(t('、'))}{focusTargets?.agree.missing?t(' · 此侧不显示')+(focusTargets.agree.id?t('，已定位关联框架或消息'):''):''}</div>}
        <WorkbenchScrollViewport ref={agreeViewportRef} data-comparison-viewport="agree" aria-label={t('对比左侧')} style={viewportStyle}>
          {targetId&&focusTargets?.agree.missing&&!focusTargets.agree.id&&<div data-comparison-missing={targetId} role="status" style={{padding:12}}>{t('此侧不显示此消息')}</div>}
          <GraphView {...props} {...props.comparisonAgreeContext} messages={displayPair.agree.messages} edges={displayPair.agree.edges} correctionVersions={props.comparisonAgreeCorrectionVersions ?? props.correctionVersions} cardWidths={props.comparisonAgreeCardWidths ?? props.cardWidths} invalidCorrectionIds={props.comparisonAgreeSuppressedRelIds ?? props.invalidCorrectionIds} hideMessageIds={props.comparisonAgreeMessages ? props.comparisonAgreeHideMessageIds : props.hideMessageIds} pendingMessageIds={focusTargets?.agree.id?[focusTargets.agree.id]:[]} highlightedMessageIds={new Set(focusTargets?.agree.id?[focusTargets.agree.id]:[])} expandAllFrames comparisonPair={false} comparisonSingle={false} comparisonDisplay="agree" comparisonSuppressedRelIds={props.comparisonAgreeSuppressedRelIds} autoCenterMessageId={null} />
        </WorkbenchScrollViewport>
      </ComparisonPane>
      <div data-comparison-divider="true" onPointerDown={handleSplitPointerDown} role="separator" aria-orientation="vertical" aria-label={t('调整对比视图宽度')}
        style={{ minWidth: 0, cursor: 'col-resize', background: 'var(--surface-3a3a3a)', borderRadius: 4, touchAction: 'none', userSelect: 'none' }} />
      <ComparisonPane side="disagree" label={inverse?annotationLabel(inverse):undefined} recommended={props.comparisonRecommendedDisplay === 'disagree'}>
        {focusedChange&&<div style={{padding:6,fontSize:12}}>{focusedChange.id} · {focusedChange.reasons.map(reason => t(reason)).join(t('、'))}{focusTargets?.disagree.missing?t(' · 此侧不显示')+(focusTargets.disagree.id?t('，已定位关联框架或消息'):''):''}</div>}
        <WorkbenchScrollViewport ref={disagreeViewportRef} data-comparison-viewport="disagree" aria-label={t('对比右侧')} style={viewportStyle}>
          {targetId&&focusTargets?.disagree.missing&&!focusTargets.disagree.id&&<div data-comparison-missing={targetId} role="status" style={{padding:12}}>{t('此侧不显示此消息')}</div>}
          <GraphView {...props} {...props.comparisonDisagreeContext} messages={displayPair.disagree.messages} edges={displayPair.disagree.edges} correctionVersions={props.comparisonDisagreeCorrectionVersions ?? props.correctionVersions} cardWidths={props.comparisonDisagreeCardWidths ?? props.cardWidths} invalidCorrectionIds={props.comparisonDisagreeSuppressedRelIds ?? props.invalidCorrectionIds} hideMessageIds={props.comparisonDisagreeMessages ? props.comparisonDisagreeHideMessageIds : props.hideMessageIds} pendingMessageIds={focusTargets?.disagree.id?[focusTargets.disagree.id]:[]} highlightedMessageIds={new Set(focusTargets?.disagree.id?[focusTargets.disagree.id]:[])} expandAllFrames comparisonPair={false} comparisonSingle={false} comparisonDisplay="disagree" comparisonSuppressedRelIds={props.comparisonDisagreeSuppressedRelIds} autoCenterMessageId={null} />
        </WorkbenchScrollViewport>
      </ComparisonPane>
      </div>

    </div>
  );
}

function GraphViewCanvas(props: GraphViewProps) {
  const t = useTranslation();
  const perspectiveName = useReadingDisplayContext()?.input.perspective?.username;
  const startPositioning = useWorkbenchDrawingTask('positioning', true);
  const renderStartedAt = performance.now();
  const {
    messages: inputMessages, edges: inputEdges, invalidCorrectionIds, draftUnits, activeTextSelectId, lastClickedMessageId,
    onMessageClick, onMessageDoubleClick, onTextMouseUp,
    onEdgeLabelSingleClick, onEdgeLabelDoubleClick,
    onFragmentAnchorClick, isFragmentSelected, onCanvasBlankClick,
    onMessageMouseDown, onMessageMouseUp,
    onDecorationIconClick, onDecorationBodyClick, onDecorationDoubleClick,
    selectedDecorations,
    onTagBodyClick, onTagDoubleClick,
    onGroupFrameClick, onGroupFrameDoubleClick,
    onInlineBadgeClick, onInlineBadgeDoubleClick,
    stakeCounts,
    onSettlementToggleTruth,
    onSettlementToggleValue,
    scopeMessageId,
    settlementOpenMsgId,
    settlementOpenType,
    onSettlementMessageCreated,
    stanceHighlight,
    settlementEntryHighlight,
    crossCanvasRelations,
    onNavigateToMessage,
    joinRelationsByTarget,
    joinRelationsBySource,
    onJoinFilterClick,
    joinStatusByMessage,
  } = props;

  const isJoinEffective = (record: Relation) => joinStatusByMessage
    ? joinStatusByMessage.get(record.id) === 'valid' : record.state?.membershipActive === true;
  const renderJoinRecords = (messageId: string, isContainer = false, compact = false) => <JoinRecordBadges
    messageId={messageId} memberRecords={joinRelationsByTarget?.get(messageId)} containerRecords={joinRelationsBySource?.get(messageId)}
    isContainer={isContainer} isEffective={isJoinEffective} onOpen={onJoinFilterClick} compact={compact}/>;

  const showJoinRecords=props.showJoinRecords??!!props.joinFilterTargetId;
  const hiddenRecordIds=useMemo(()=>new Set(inputMessages.filter(message=>isSettlementRecord(message)||message.kind==='join'&&!showJoinRecords).map(message=>message.id)),[inputMessages,showJoinRecords]);
  const availableMessages = useMemo(()=>inputMessages.filter(message=>!hiddenRecordIds.has(message.id)),[inputMessages,hiddenRecordIds]);
  const availableEdges = useMemo(()=>inputEdges.filter(edge=>![edge.relationMessageId,edge.from.messageId,edge.to.messageId].some(id=>hiddenRecordIds.has(id))),[inputEdges,hiddenRecordIds]);
  const [localDiscussionView,setLocalDiscussionView] = useState<{mode:'graph'|'discussion';collapsed:readonly string[]}>({mode:'graph',collapsed:[]});
  const discussionView = props.discussionView ?? localDiscussionView;
  const discussionEnabled = discussionView.mode === 'discussion';
  const [hiddenDiscussionSummaries, setHiddenDiscussionSummaries] = useState<ReadonlySet<string>>(() => new Set());
  const [discussionHeaderWidths, setDiscussionHeaderWidths] = useState<Readonly<Record<string, number>>>({});
  const measureDiscussionHeaders = useCallback((widths: Readonly<Record<string, number>>) => setDiscussionHeaderWidths(previous => {
    let next = previous;
    for (const [key, width] of Object.entries(widths)) {
      if (Math.abs((previous[key] ?? 0) - width) <= 1) continue;
      if (next === previous) next = { ...previous };
      (next as Record<string, number>)[key] = width;
    }
    return next;
  }), []);
  const [discussionRelationVisibility, setDiscussionRelationVisibility] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [revealedDiscussionRelationIds, setRevealedDiscussionRelationIds] = useState<string[]>([]);
  const toggleDiscussionSummary = useCallback((key: string) => setHiddenDiscussionSummaries(previous => {
    const next = new Set(previous);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  }), []);
  const activeDiscussionCollapsed = useMemo(()=>{
    if (!discussionEnabled || !discussionView.collapsed.length) return discussionView.collapsed;
    const manual = manualDiscussionTargets({messages:availableMessages,edges:availableEdges,traceMode:!!props.traceFrameIds?.size});
    return discussionView.collapsed.filter(key=>{
      try { return !manual.has(JSON.parse(key)[0]); } catch { return true; }
    });
  },[discussionEnabled,discussionView.collapsed,availableMessages,availableEdges,props.traceFrameIds]);
  const discussionBranches = useMemo(()=>discussionEnabled ? projectDiscussionBranches({
    messages:availableMessages,edges:availableEdges,collapsed:activeDiscussionCollapsed,deferVisibilityToLayout:true,
  }) : null,[discussionEnabled,availableMessages,availableEdges,activeDiscussionCollapsed]);
  // Folding changes the drawing only. Semantic stance chains and original
  // target addresses always see the complete scene.
  const messages = availableMessages, edges = availableEdges;
  const discussionOwnershipRef = useRef<DiscussionOwnership>();
  const relatedByTarget=useMemo(()=>indexRelatedMessages(props.relatedMessages??availableMessages,props.rejectedContainerIds),[props.relatedMessages,availableMessages,props.rejectedContainerIds]);
  const changeDiscussionView = useCallback((next:{mode:'graph'|'discussion';collapsed:readonly string[]})=>{
    setLocalDiscussionView(next);
    props.onDiscussionViewChange?.(next);
  },[props.onDiscussionViewChange]);
  const toggleDiscussionBranch = (key:string) => {
    const collapsed = new Set(discussionView.collapsed);
    const collapsing = !collapsed.has(key);
    if (collapsing) collapsed.add(key); else collapsed.delete(key);
    const next = {mode:discussionView.mode,collapsed:[...collapsed]};
    changeDiscussionView(next);
    if (collapsing) {
      const targetId = discussionBranches?.groups.find(group => group.key === key)?.targetId;
      if (targetId) props.onDiscussionBranchCollapse?.(targetId);
    }
  };
  const discussionTargetIds = useMemo(()=>discussionBranches?.textTargetIds??new Set<string>(),[discussionBranches]);
  const widthContext = useContext(CardWidthContext);
  const readingLinks = useContext(ReadingTextLinksContext);
  const traceFrameIds = props.traceFrameIds ?? new Set<string>();
  // Expanded frame IDs are only meaningful inside an active trace window.
  // Do not let stale expansion state turn the ordinary graph into a trace view.
  const isTraceWindow = traceFrameIds.size > 0;
  // An entering trace can briefly render with the previous expansion state.
  // Only frames belonging to the current trace may be rendered as expanded.
  const traceExpandedFrameIds = useMemo(
    () => new Set([...[...(props.traceExpandedFrameIds ?? [])].filter(id=>props.traceFrameIds?.has(id)),
      ...props.expandedFrameIds ?? []].filter(id => !props.rejectedContainerIds?.has(id))),
    [props.traceExpandedFrameIds,props.traceFrameIds,props.expandedFrameIds,props.rejectedContainerIds],
  );
  const comparisonSuppressedRelIds = props.comparisonSuppressedRelIds ?? EMPTY_COMPARISON_SUPPRESSED_REL_IDS;
  const rejectedRelationIds=props.rejectedRelationIds??(comparisonSuppressedRelIds.size?comparisonSuppressedRelIds:undefined);
  const effectiveHideMessageIds = useMemo(() =>new Set([...props.hideMessageIds??[],
    ...hiddenInactiveRelationIds(messages,comparisonSuppressedRelIds)]),
    [props.hideMessageIds,comparisonSuppressedRelIds,messages]);

  const canvasRef = useRef<HTMLDivElement|null>(null);
  const frameViewKey=props.comparisonDisplay??'main';
  // A new comparison opens both sides fully. Tracing and viewing restore their
  // own manual choices after switching presentations or returning in history.
  const resetFullOverrides=props.expandAllFrames&&!!props.comparisonDisplay&&!props.comparisonSingle;
  const [frameViewSizes,setFrameViewSizes]=useState<Record<string,FrameViewSize>>(()=>props.frameViewStateRef?.current[frameViewKey]?.sizes??{});
  const [frameScrolls,setFrameScrolls]=useState<Record<string,FrameScroll>>(()=>props.frameViewStateRef?.current[frameViewKey]?.scrolls??{});
  const [frameFullOverrides,setFrameFullOverrides]=useState<Record<string,boolean>>(()=>resetFullOverrides?{}:props.frameViewStateRef?.current[frameViewKey]?.full??{});
  const [collapsedFrameIds,setCollapsedFrameIds]=useState<Set<string>>(()=>new Set(props.frameViewStateRef?.current[frameViewKey]?.collapsed));
  const [hiddenFrameHeaderIds,setHiddenFrameHeaderIds]=useState<Set<string>>(()=>new Set(props.frameViewStateRef?.current[frameViewKey]?.hiddenHeaders));
  const toggleFrameVisibility=(id:string,header=false)=>{
    (header?setHiddenFrameHeaderIds:setCollapsedFrameIds)(previous=>{
      const next=new Set(previous);if(next.has(id))next.delete(id);else next.add(id);return next;
    });
  };
  const restoredFrameKey=useRef(props.frameViewRestoreKey);
  useLayoutEffect(()=>{
    if(restoredFrameKey.current===props.frameViewRestoreKey)return;
    restoredFrameKey.current=props.frameViewRestoreKey;
    const saved=props.frameViewStateRef?.current[frameViewKey];
    setFrameViewSizes(saved?.sizes??{});setFrameScrolls(saved?.scrolls??{});setFrameFullOverrides(resetFullOverrides?{}:saved?.full??{});
    setCollapsedFrameIds(new Set(saved?.collapsed));setHiddenFrameHeaderIds(new Set(saved?.hiddenHeaders));
  },[props.frameViewRestoreKey,props.frameViewStateRef,frameViewKey,resetFullOverrides]);
  useLayoutEffect(()=>{
    if(props.frameViewStateRef)props.frameViewStateRef.current[frameViewKey]={sizes:frameViewSizes,scrolls:frameScrolls,full:frameFullOverrides,collapsed:[...collapsedFrameIds],hiddenHeaders:[...hiddenFrameHeaderIds]};
  },[props.frameViewStateRef,frameViewKey,frameViewSizes,frameScrolls,frameFullOverrides,collapsedFrameIds,hiddenFrameHeaderIds]);
  const frameViewsRef=useRef<ReturnType<typeof projectFrameViewports>|null>(null);
  const edgeNavigationAnchorsRef=useRef(new Map<string,{start:LayoutBox;label?:LayoutBox}>());
  const resizeFrame=useCallback((id:string,value:FrameViewSize|undefined)=>{
    setFrameViewSizes(previous=>{const next={...previous};if(value)next[id]=value;else delete next[id];return next;});
    if(!value)setFrameScrolls(previous=>{const next={...previous};delete next[id];return next;});
  },[]);
  const scrollFrame=useCallback((id:string,value:FrameScroll)=>setFrameScrolls(previous=>previous[id]?.left===value.left&&previous[id]?.top===value.top?previous:{...previous,[id]:value}),[]);
  const cardRefs = useRef<Record<string,HTMLDivElement|null>>({});
  const contentRefs = useRef<Record<string,HTMLDivElement|null>>({});
  const headerRefs = useRef<Record<string,HTMLDivElement|null>>({});
  const textRefs = useRef<Record<string,SVGTextElement|null>>({});
  const [expandedFrameIds, setExpandedFrameIds] = useState<string[]>([]);
  const [revealedFrameIds, setRevealedFrameIds] = useState<string[]>([]);
  const [expandedDecorationIds,setExpandedDecorationIds]=useState<Set<string>>(()=>new Set());
  const visibleDecorationIds=useMemo(()=>{
    if(!props.pendingMessageIds?.length)return expandedDecorationIds;
    const pending=new Set(props.pendingMessageIds),visible=new Set(expandedDecorationIds);
    for(const [host,groups] of props.reviewVoteGroups??[])if(groups.some(group=>group.votes.some(vote=>pending.has(vote.id))))visible.add(host);
    return visible;
  },[expandedDecorationIds,props.pendingMessageIds,props.reviewVoteGroups]);
  const highlightKey=JSON.stringify([...new Set([...(props.highlightedMessageIds??[]),...props.decorationExpansion?.messageIds??[],
    ...props.localAgreeCounts?.keys()??[]])].sort());
  const expansionKey=JSON.stringify([highlightKey,props.decorationExpansion?.requestId]);
  const automaticDecorations=useMemo(()=>JSON.parse(highlightKey) as string[],[highlightKey]);
  useLayoutEffect(()=>{
    setExpandedDecorationIds(previous=>automaticDecorations.every(id=>previous.has(id))?previous:new Set([...previous,...automaticDecorations]));
  },[expansionKey,automaticDecorations]);
  const renderDecorationToggle=(ids:string|string[],style?:React.CSSProperties,edgeId?:string)=>{
    const messageIds=typeof ids==='string'?[ids]:ids;
    const expanded=messageIds.some(id=>visibleDecorationIds.has(id));
    return <button key={`decoration-toggle-${messageIds[0]}`} type="button"
      data-decoration-toggle={messageIds[0]} data-rel-overlay="true" data-frame-edge-id={edgeId}
      aria-label={t('{0}装饰 {1}', expanded?t('收起'):t('显示'), messageIds[0])} aria-expanded={expanded}
      title={t('{0}表态、标注和审核投票', expanded?t('收起'):t('显示'))}
      onMouseDown={event=>event.stopPropagation()} onMouseUp={event=>event.stopPropagation()}
      onKeyDown={event=>event.stopPropagation()} onDoubleClick={event=>event.stopPropagation()}
      onClick={event=>{
        event.stopPropagation();
        if(!expanded)for(const id of messageIds)props.onExpandDecorations?.(id);
        setExpandedDecorationIds(previous=>{
          const next=new Set(previous);
          for(const id of messageIds){
            if(expanded)next.delete(id);
            else next.add(id);
          }
          return next;
        });
      }}
      style={{display:'inline-flex',alignItems:'center',justifyContent:'center',width:EDGE_HINT_W,height:EDGE_HINT_W,
        padding:0,border:'1px solid var(--line-444)',borderRadius:3,background:'var(--surface-1f1f1f)',color:'var(--ink-cbd5e1)',fontSize:10,
        lineHeight:1,flexShrink:0,cursor:'pointer',pointerEvents:'auto',...style}}>{expanded?'▾':'▸'}</button>;
  };
  const cardFrameIds = useMemo(() => new Set([...expandedFrameIds, ...revealedFrameIds,
    ...(widthContext?.editing ? [widthContext.editing.messageId] : []),
    ...(props.comparisonDisplay&&props.comparisonTargetId?[props.comparisonTargetId]:[])]), [expandedFrameIds, revealedFrameIds,props.comparisonDisplay,props.comparisonTargetId,widthContext?.editing?.messageId]);
  const resolveRevealIds = useCallback((ids: string[], detail: VirtualMessageRevealDetail) => {
    if (discussionEnabled && activeDiscussionCollapsed.length) {
      // Only explicit navigation targets reopen regions. Attached labels are
      // mounted for the locator but must not undo a fold of the target's children.
      const collapsed = revealDiscussionBranches({messages:availableMessages,edges:availableEdges,
        collapsed:activeDiscussionCollapsed,messageIds:detail.ids,ownership:discussionOwnershipRef.current});
      if (collapsed.length !== activeDiscussionCollapsed.length) {
        detail.positioningPending = true;
        const active = new Set(activeDiscussionCollapsed), retained = new Set(collapsed);
        changeDiscussionView({...discussionView,collapsed:discussionView.collapsed.filter(key=>!active.has(key)||retained.has(key))});
      }
    }
    const targets = new Set(ids);
    const decorationEdges=new Map<string,DemoEdge[]>();
    const relationEdges=new Map<string,DemoEdge[]>();
    for(const edge of edges)relationEdges.set(edge.relationMessageId,[...(relationEdges.get(edge.relationMessageId)??[]),edge]);
    // A summarized record still needs its own label during navigation (including
    // post-send positioning). Reveal explicit targets, not every attached edge,
    // and restore the user's visibility choices when the locator releases them.
    const revealedRelations = detail.ids.filter(id => relationEdges.has(id));
    if (revealedRelations.length !== revealedDiscussionRelationIds.length
      || revealedRelations.some((id, index) => id !== revealedDiscussionRelationIds[index])) {
      detail.positioningPending = true;
      setRevealedDiscussionRelationIds(revealedRelations);
    }
    for(const edge of edges)if(['agree','disagree','tag'].includes(edge.relationType)||getPresentationSpec(edge.relationType).kind==='inline-badge')
      decorationEdges.set(edge.relationMessageId,[...(decorationEdges.get(edge.relationMessageId)??[]),edge]);
    const revealedDecorations=new Set<string>(),visited=new Set<string>(),queue=[...ids];
    for(const [host,groups] of props.reviewVoteGroups??[]){
      if(groups.some(group=>group.votes.some(vote=>targets.has(vote.id)))){
        revealedDecorations.add(host);targets.add(host);queue.push(host);
      }
    }
    for(let index=0;index<queue.length;index++)for(const edge of decorationEdges.get(queue[index])??[]){
      const target=edge.to.messageId;
      revealedDecorations.add(target);
      if(visited.has(target))continue;
      visited.add(target);targets.add(target);queue.push(target);
    }
    const frames = messages.filter(message => message.relationType === 'arrange' && targets.has(message.id)).map(message => message.id);
    const views=frameViewsRef.current;
    if(views){
      const revealTargets=[...targets].flatMap(id=>[id,...views.ancestors(id)]);
      const reopen=revealTargets.filter(id=>collapsedFrameIds.has(id)&&!detail.ids.includes(id));
      const showHeaders=detail.ids.filter(id=>hiddenFrameHeaderIds.has(id));
      if(reopen.length||showHeaders.length){
        detail.positioningPending=true;
        if(reopen.length)setCollapsedFrameIds(previous=>new Set([...previous].filter(id=>!reopen.includes(id))));
        if(showHeaders.length)setHiddenFrameHeaderIds(previous=>new Set([...previous].filter(id=>!showHeaders.includes(id))));
      }
      // Reveal the relation's label inside its enclosing frames before the
      // outer pane and navigation mask locate that same label.
      const anchorBoxes=new Map<string,LayoutBox>();
      const host=(id:string,seen=new Set<string>()):string=>{
        if(views.layout[id]||views.frameRects[id]||seen.has(id))return id;
        seen.add(id);const edge=relationEdges.get(id)?.[0];
        return edge?host(edge.from.messageId.startsWith('anon:')?edge.to.messageId:edge.from.messageId,seen):id;
      };
      const anchors=detail.ids.slice(0,1).flatMap(id=>{
        const owned=relationEdges.get(id)??[],directed=owned.filter(edge=>getPresentationSpec(edge.relationType).kind==='edge-label'&&!edge.from.messageId.startsWith('anon:'));
        if(!directed.length&&(views.layout[id]||views.frameRects[id])){
          const frame=views.frameRects[id];
          if(frame){
            // A large frame's center can hide its header inside an ancestor's
            // viewport. Reveal the same header that message navigation locates.
            const header=cardRefs.current[id],type=messages.find(message=>message.id===id)?.relationType;
            const box=type==='classify'||type==='summary'?getGroupHeaderRect(frame,header?.offsetHeight||GROUP_HEADER_HEIGHT)
              :{...getMergeCardHeaderRect(frame,header?.offsetWidth||undefined),height:header?.offsetHeight||MERGE_CARD_H};
            for(const parent of views.ancestors(id)){box.x+=views.offsets[parent]?.left??0;box.y+=views.offsets[parent]?.top??0;}
            anchorBoxes.set(id,box);
          }
          return [id];
        }
        return (directed.length?directed:owned).slice(0,1).map(edge=>{
          const directed=getPresentationSpec(edge.relationType).kind==='edge-label'&&!edge.from.messageId.startsWith('anon:');
          const anchor=host(directed?edge.from.messageId:edge.to.messageId),geometry=directed?edgeNavigationAnchorsRef.current.get(id):undefined;
          // Cross-frame edges only render after their endpoint is visible.
          // Their label is outside that source viewport; the pane locates it next.
          const sharedViewport=JSON.stringify(views.ancestors(anchor))===JSON.stringify(views.ancestors(host(edge.to.messageId)));
          const label=geometry&&(sharedViewport?geometry.label??geometry.start:geometry.start);
          if(label){
            let {x,y}=label;
            for(const parent of views.ancestors(anchor)){x+=views.offsets[parent]?.left??0;y+=views.offsets[parent]?.top??0;}
            anchorBoxes.set(anchor,{...label,x,y});
          }
          return anchor;
        });
      });
      // A new review destination reopens only its enclosing frames. A manual
      // collapse remains in place until navigation actually needs that path.
      if(props.expandAllFrames){
        const ancestors=new Set([...anchors,...targets].flatMap(id=>views.ancestors(id)));
        const reopen=[...ancestors].filter(id=>frameFullOverrides[id]===false);
        if(reopen.length){
          detail.positioningPending=true;
          setFrameFullOverrides(previous=>({...previous,...Object.fromEntries(reopen.map(id=>[id,true]))}));
        }
      }
      const next=views.reveal([...new Set(anchors)],anchorBoxes);
      if(Object.entries(next).some(([id,offset])=>views.offsets[id]?.left!==offset.left||views.offsets[id]?.top!==offset.top)){
        detail.positioningPending=true;
        setFrameScrolls(previous=>({...previous,...next}));
      }
    }
    setExpandedDecorationIds(previous=>[...revealedDecorations].every(id=>previous.has(id))?previous:new Set([...previous,...revealedDecorations]));
    setRevealedFrameIds(previous => previous.length === frames.length && previous.every((id, index) => id === frames[index]) ? previous : frames);
    // Keep an explicitly visited arrangement card open when the locator fades,
    // so its header does not disappear and move the destination out of view.
    const visitedFrames=frames.filter(id=>detail.ids.includes(id));
    if(visitedFrames.length)setExpandedFrameIds(previous=>visitedFrames.every(id=>previous.includes(id))?previous:[...new Set([...previous,...visitedFrames])]);
    // Keep jumped-to decorations expanded until the user collapses them.
    return [...new Set([...ids,...revealedDecorations,...frames])];
  }, [messages, edges,discussionEnabled,discussionView,activeDiscussionCollapsed,availableMessages,availableEdges,changeDiscussionView,props.expandAllFrames,frameFullOverrides,collapsedFrameIds,hiddenFrameHeaderIds,revealedDiscussionRelationIds,props.reviewVoteGroups]);

  const { msgMap, edgesByRelMsg, classifyRelMsgIds, relationCardMsgIds, normals,
    layoutEdges, hiddenTargetIds, correctionsByTargetMsgId: renderedCorrectionsByTargetMsgId, frameBlocks, frameDepthMap,
    correctedEdgeIdsByRelMsg, pipelineCol, pipelineMaxCol } = useMemo(() => projectGraphScene({
      messages, edges, traceExpandedFrameIds, isTraceWindow,expandedFrameIds:props.expandedFrameIds,showJoinRecords,standaloneMessageIds:props.standaloneMessageIds,forceCardMessageIds:props.forceCardMessageIds,rejectedContainerIds:props.rejectedContainerIds,rejectedRelationIds,hiddenMessageIds:effectiveHideMessageIds,cardFrameIds,
      discussionTargetIds:discussionEnabled?discussionTargetIds:undefined,
    }), [messages, edges, traceExpandedFrameIds, isTraceWindow,props.expandedFrameIds,showJoinRecords,props.standaloneMessageIds,props.forceCardMessageIds,props.rejectedContainerIds,rejectedRelationIds,effectiveHideMessageIds,cardFrameIds,discussionEnabled,discussionTargetIds]);
  const availableFrameWidth=useAvailableFrameWidth(canvasRef,frameBlocks.some(frame=>frame.hasGroupHeader));

  const measuredHeights = useCardMeasurements(canvasRef, cardRefs);
  useWorkbenchDrawingCommit();
  const headerWidths = useCardHeaderWidths(canvasRef);
  const savedWidths = useMemo(() => props.cardWidths ?? widthContext?.widths ?? effectiveCardWidths(messages, edges), [props.cardWidths, widthContext?.widths, messages, edges]);
  const measuredWidths = useMemo(() => {
    const result: Record<string, number> = {};
    for (const message of messages) result[message.id] = Math.max(['merge','arrange'].includes(message.relationType??'') ? ORGANIZATION_CARD_W : CARD_W, headerWidths[message.id] ?? 0,
      widthContext?.editing?.messageId === message.id ? widthContext.editing.width : savedWidths[message.id] ?? 0);
    return result;
  }, [messages, headerWidths, savedWidths, widthContext?.editing]);
  const [selectedActualRects, setSelectedActualRects] = useState<Record<string, Rect>>({});

  const canvasRightPad = props.comparisonDisplay ? CANVAS_RIGHT_PAD + COMPARISON_CANVAS_EXTRA_RIGHT_PAD : CANVAS_RIGHT_PAD;
  const canvasWidth = GRID_LEFT + CARD_W + canvasRightPad;
  const selectedAnnotationRelMsgIds = useMemo(() => {
    const selected = new Set<string>();
    if (lastClickedMessageId) selected.add(lastClickedMessageId);
    for (const u of draftUnits) selected.add(u.messageId);
    const annotationIds = new Set<string>();
    for (const relId of selected) {
      const relType = edgesByRelMsg.get(relId)?.[0]?.relationType
        ?? (msgMap.get(relId)?.kind === 'relation' ? msgMap.get(relId)?.relationType : undefined);
      if (relType === 'annotation') annotationIds.add(relId);
    }
    return annotationIds;
  }, [lastClickedMessageId, draftUnits, edgesByRelMsg, msgMap]);

  const annotationTargetFragmentHints = useMemo(() => {
    const fragmentKeys = new Set<string>();
    if (selectedAnnotationRelMsgIds.size === 0) return fragmentKeys;
    for (const e of edges) {
      if (e.relationType !== 'annotation') continue;
      if (!selectedAnnotationRelMsgIds.has(e.relationMessageId)) continue;
      if (selectionIsText(e.to.selection)) {
        fragmentKeys.add(e.id);
      }
    }
    return fragmentKeys;
  }, [edges, selectedAnnotationRelMsgIds]);

  const notifyUsersByRelationMsg = useMemo(() => {
    const result = new Map<string, Array<{ id: string; username: string }>>();
    for (const message of messages) {
      if (message.kind !== 'relation' || message.relationType !== 'notify') continue;
      const payloadUsers = Array.isArray(message.relationPayload?.notifyUsers)
        ? message.relationPayload.notifyUsers.filter(user => user && typeof user.id === 'string' && typeof user.username === 'string')
        : [];
      if (payloadUsers.length > 0) {
        result.set(message.id, Array.from(new Map(payloadUsers.map(user => [user.id, user])).values()));
        continue;
      }
      const ids = Array.isArray(message.relationPayload?.notifyUserIds)
        ? message.relationPayload.notifyUserIds.filter((id): id is string => typeof id === 'string')
        : [];
      if (ids.length > 0) result.set(message.id, Array.from(new Set(ids), id => ({ id, username: t('与会者 {0}', id) })));
    }
    return result;
  }, [messages, t]);

  const correctionVersionsByTargetMsgId = useMemo(
    () => props.correctionVersions ?? computeCorrectionVersions(messages, edges, invalidCorrectionIds),
    [props.correctionVersions, messages, edges, invalidCorrectionIds],
  );
  const correctionMessagesById = useMemo(() => new Map((props.relatedMessages ?? messages).map(message => [message.id, message])), [props.relatedMessages, messages]);
  const correctionsByTargetMsgId = useMemo(() => {
    const records = new Map(renderedCorrectionsByTargetMsgId);
    if (!props.comparisonDisplay) return records;
    // Ineffective corrections lose their display edges, but their history and
    // denominator remain visible on both comparison sides.
    for (const [targetMsgId, entry] of correctionVersionsByTargetMsgId) {
      const versions = [...records.get(targetMsgId) ?? []];
      for (const version of entry.versions) if (!versions.some(record => record.relMsgId === version.correctionId)) {
        versions.push({ relMsgId: version.correctionId, targetMsgId });
      }
      records.set(targetMsgId, versions);
    }
    for (const message of correctionMessagesById.values()) {
      if (message.relationType !== 'correct' || message.relationPayload?.correctionKind !== 'WIDTH') continue;
      for (const target of message.targetRefs ?? []) {
        const targetMsgId = target.kind === 'relation' ? target.relationId : target.messageId;
        const versions = [...records.get(targetMsgId) ?? []];
        if (!versions.some(record => record.relMsgId === message.id)) versions.push({ relMsgId: message.id, targetMsgId });
        records.set(targetMsgId, versions);
      }
    }
    return records;
  }, [renderedCorrectionsByTargetMsgId, correctionVersionsByTargetMsgId, correctionMessagesById, props.comparisonDisplay]);

  // Organizations are measured bottom-up once. Their measured dimensions are
  // known before placing the outer scene, so no correction/avoidance passes run.
  const discussionRegionInputs = useMemo(() => discussionBranches?.groups.map(group => ({ ...group, headerWidth: discussionHeaderWidths[group.key] })),
    [discussionBranches, discussionHeaderWidths]);
  const layoutJob = useMemo(
    () => ({ kind: 'layout' as const, input: {
      normals, colOf: pipelineCol, measuredHeights, measuredWidths,
      maxCol: pipelineMaxCol, correctedTargetIds: hiddenTargetIds,
      frameBlocks, frameViewSizes, frameFullOverrides, collapsedFrameIds, hiddenFrameHeaderIds, expandAllFrames: props.expandAllFrames, availableFrameWidth, allMessages: messages, edges: layoutEdges, traceMode: isTraceWindow,
      structureOrder: props.structureOrder,
      localAgreeCounts: props.localAgreeCounts,
      discussionLayout: discussionEnabled,
      discussionRegions: discussionRegionInputs,
    } }),
    [normals, pipelineCol, pipelineMaxCol, measuredHeights, measuredWidths,
      hiddenTargetIds, frameBlocks, frameViewSizes, frameFullOverrides, collapsedFrameIds, hiddenFrameHeaderIds, props.expandAllFrames, availableFrameWidth, messages, layoutEdges, isTraceWindow, props.structureOrder,props.localAgreeCounts,discussionEnabled,discussionRegionInputs],
  );
  const sceneLayout = useSceneComputation(layoutJob, true, undefined, computeSceneLayout);
  const naturalScene=sceneLayout??EMPTY_SCENE_LAYOUT;
  discussionOwnershipRef.current=discussionEnabled&&naturalScene.hiddenAtomIds ? {
    hiddenAtomIds:naturalScene.hiddenAtomIds,discussionParents:naturalScene.discussionParents??{},discussionOwnerRegions:naturalScene.discussionOwnerRegions??{},
  } : undefined;
  const discussionHiddenIds=useMemo(()=>new Set(naturalScene.hiddenAtomIds??[]),[naturalScene]);
  const sceneInstance = useId();
  const sceneRevision = useRef({value:naturalScene,revision:0});
  if (sceneRevision.current.value !== naturalScene) sceneRevision.current = {value:naturalScene,revision:sceneRevision.current.revision+1};
  const effectiveFrameSizes=useMemo(()=>Object.fromEntries(Object.entries({...naturalScene.frameViewportSizes,...frameViewSizes})
    .filter(([id])=>!naturalScene.fullFrameIds.includes(id)&&!collapsedFrameIds.has(id))),[naturalScene.frameViewportSizes,naturalScene.fullFrameIds,frameViewSizes,collapsedFrameIds]);
  const manualFrameIds=useMemo(()=>new Set(Object.keys(frameViewSizes)),[frameViewSizes]);
  const frameViews=useMemo(()=>projectFrameViewports(naturalScene.layout,naturalScene.frameRects,naturalScene.frameContentRects??{},frameBlocks,effectiveFrameSizes,frameScrolls,CANVAS_RIGHT_PAD,manualFrameIds),[naturalScene,frameBlocks,effectiveFrameSizes,frameScrolls,manualFrameIds]);
  frameViewsRef.current=frameViews;
  const {layout,frameRects:finalFrameRects}=frameViews;
  // Give a promoted card a brief accent in place. Never move keyboard focus,
  // scroll the host's viewport, or cover an editor with a navigation overlay.
  const lastRankedScene = useRef<{ scene: typeof naturalScene; counts: ReadonlyMap<string, number> }>();
  useLayoutEffect(() => {
    const counts = props.localAgreeCounts, previous = lastRankedScene.current;
    if (!counts) { lastRankedScene.current = undefined; return; }
    if (previous?.scene === naturalScene) return; // worker still has the previous layout
    lastRankedScene.current = { scene: naturalScene, counts };
    if (!previous || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    for (const [id, count] of counts) {
      const from = previous.scene.layout[id], to = naturalScene.layout[id];
      if (!from || !to || from.y <= to.y || count <= (previous.counts.get(id) ?? 0)) continue;
      cardRefs.current[id]?.animate?.([
        { filter: 'drop-shadow(0 0 5px var(--location-accent))', translate: '0 12px' },
        { filter: 'drop-shadow(0 0 10px transparent)', translate: '0 0' },
      ], { duration: 940, easing: 'ease-out' });
      break;
    }
  }, [naturalScene, props.localAgreeCounts]);
  const frameClipFor=useMemo(()=>createFrameClipResolver(frameViews,edges),[frameViews,edges]);
  const {colOf,canvasHeight}=naturalScene;
  const discussionTextStats=useMemo(()=>discussionEnabled?computeDiscussionRegionTextStats({
    messages,parents:naturalScene.discussionParents??{},ownerRegions:naturalScene.discussionOwnerRegions??{},
    relationTypes:naturalScene.discussionRelationTypes??{},
    regions:discussionBranches?.groups??[],frameIds:new Set(frameBlocks.map(frame=>frame.relMsgId)),
  }):new Map(),[discussionEnabled,messages,naturalScene,discussionBranches,frameBlocks]);
  const discussionRegions = useMemo(()=>discussionEnabled ? (naturalScene.discussionRegions??[]).flatMap(region=>{
    if (!discussionBranches?.groupsByTarget.has(region.targetId)) return [];
    const original = naturalScene.layout[region.targetId] ?? naturalScene.frameRects[region.targetId];
    const displayed = layout[region.targetId] ?? finalFrameRects[region.targetId];
    if (!original || !displayed) return [];
    return [{...region,textCounts:discussionTextStats.get(region.key),x:region.x+displayed.x-original.x,y:region.y+displayed.y-original.y}];
  }) : [],[discussionEnabled,naturalScene,layout,finalFrameRects,discussionBranches,discussionTextStats]);
  const summaryProjection = useMemo(() => summarizeDiscussionEdges({ messages,
    edges: discussionEnabled ? edges.filter(edge => (!props.visibleEdgeIds || props.visibleEdgeIds.has(edge.id))
      && (!props.visibleMessageIds || props.visibleMessageIds.has(edge.to.messageId))) : [],
    regions: discussionRegions, ownerRegions: naturalScene.discussionOwnerRegions ?? {}, parents: naturalScene.discussionParents ?? {},
  }), [messages, edges, discussionEnabled, props.visibleEdgeIds, props.visibleMessageIds, discussionRegions, naturalScene]);
  const discussionSummaryCounts = useMemo(() => new Map(summaryProjection.summaries.map(summary => [summary.region.key, summary.recordIds.length])), [summaryProjection]);
  const hiddenSummarizedRelationIds = useMemo(() => new Set([...summaryProjection.hiddenRecordIds].filter(id =>
    !revealedDiscussionRelationIds.includes(id) && !(discussionRelationVisibility.get(id) ?? props.standaloneMessageIds?.has(id) ?? false))),
    [summaryProjection, discussionRelationVisibility, props.standaloneMessageIds, revealedDiscussionRelationIds]);
  const showDiscussionRelation = (id: string, shown: boolean) => {
    setDiscussionRelationVisibility(previous => new Map(previous).set(id, shown));
    if (shown && discussionEnabled && activeDiscussionCollapsed.length) {
      const collapsed = revealDiscussionBranches({ messages, edges, collapsed: activeDiscussionCollapsed, messageIds: [id], ownership: discussionOwnershipRef.current });
      if (collapsed.length !== activeDiscussionCollapsed.length) {
        const active = new Set(activeDiscussionCollapsed), retained = new Set(collapsed);
        changeDiscussionView({ ...discussionView, collapsed: discussionView.collapsed.filter(key => !active.has(key) || retained.has(key)) });
      }
    }
  };
  const toggleDiscussionRelation = (id: string) => showDiscussionRelation(id, hiddenSummarizedRelationIds.has(id));
  const viewRelatedRelation = (id: string) => {
    // The trace's explicit record IDs reveal the original edge without changing
    // the previous canvas's per-relation display choices.
    if (props.onRelatedRelationView) setDiscussionRelationVisibility(previous => {
      if (!previous.has(id)) return previous;
      const next = new Map(previous); next.delete(id); return next;
    });
    else showDiscussionRelation(id, true);
    (props.onRelatedRelationView ?? onNavigateToMessage)?.(id);
  };
  useLayoutEffect(()=>{
    const canvas=canvasRef.current;if(!canvas)return;
    const wheel=(event:WheelEvent)=>{
      if(event.ctrlKey||event.target instanceof Element&&event.target.closest('[data-frame-scrollbar],[data-frame-size-controls],input,select,textarea'))return;
      const views=frameViewsRef.current;if(!views)return;
      const bounds=canvas.getBoundingClientRect(),scaleX=canvas.offsetWidth?bounds.width/canvas.offsetWidth:1,scaleY=canvas.offsetHeight?bounds.height/canvas.offsetHeight:1;
      const x=(event.clientX-bounds.left)/(scaleX||1),y=(event.clientY-bounds.top)/(scaleY||1);
      for(const [id,viewport] of Object.entries(views.viewports).sort(([a],[b])=>views.ancestors(b).length-views.ancestors(a).length)){
        const clip=views.extent(id,viewport);if(x<clip.x||x>clip.x+clip.width||y<clip.y||y>clip.y+clip.height)continue;
        const current=views.offsets[id],content=views.contentRects[id],factor=event.deltaMode===1?16:event.deltaMode===2?viewport.height:1;
        const left=Math.max(0,Math.min(content.width-viewport.width,current.left+(event.shiftKey?event.deltaY:event.deltaX)*factor));
        const top=Math.max(0,Math.min(content.height-viewport.height,current.top+(event.shiftKey?0:event.deltaY)*factor));
        if(left===current.left&&top===current.top)continue;
        event.preventDefault();event.stopPropagation();scrollFrame(id,{left,top});return;
      }
    };
    canvas.addEventListener('wheel',wheel,{passive:false});return()=>canvas.removeEventListener('wheel',wheel);
  },[naturalScene.frameContentRects,scrollFrame]);
  const visibleNormals = useMemo(() => normals.filter(message=>!discussionHiddenIds.has(message.id)&&(!props.visibleMessageIds||props.visibleMessageIds.has(message.id))), [normals, props.visibleMessageIds,discussionHiddenIds]);
  const visibleNormalIds = useMemo(() => visibleNormals.map(message => message.id), [visibleNormals]);
  const branchEdgeIds = useMemo(() => {
    if (!discussionBranches) return null;
    const ids = new Set(discussionBranches.edgeIds);
    // Saved folds with no owned text have no entry and must not hide pure votes.
    const placements = projectStanceLayoutEdges(messages, edges);
    for (let index = 0; index < edges.length; index++) {
      const edge = placements[index];
      if (isDiscussionType(edge.relationType) && !discussionTextStats.get(discussionBranchKey(edge.to.messageId, edge.relationType))?.total) ids.add(edges[index].id);
    }
    return ids;
  }, [discussionBranches, messages, edges, discussionTextStats]);
  const visibleEdges = useMemo(() => edges.filter(edge=>(!props.visibleEdgeIds||props.visibleEdgeIds.has(edge.id))
    &&(!branchEdgeIds||branchEdgeIds.has(edge.id))
    &&![edge.relationMessageId,edge.from.messageId,edge.to.messageId].some(id=>discussionHiddenIds.has(id))), [edges, props.visibleEdgeIds,branchEdgeIds,discussionHiddenIds]);
  const drawableEdges = useMemo(() => visibleEdges.filter(edge => !summaryProjection.hiddenEdgeIds.has(edge.id)
    || !hiddenSummarizedRelationIds.has(edge.relationMessageId)), [visibleEdges, summaryProjection, hiddenSummarizedRelationIds]);
  const hiddenRoutingIds=useMemo(()=>{
    if(!discussionEnabled)return discussionHiddenIds;
    const hidden=new Set(discussionHiddenIds),recordIds=new Set(visibleEdges.map(edge=>edge.relationMessageId));
    const cards=new Set(visibleNormalIds);
    for(const edge of edges)if(!recordIds.has(edge.relationMessageId)&&!cards.has(edge.relationMessageId)&&!finalFrameRects[edge.relationMessageId])hidden.add(edge.relationMessageId);
    return hidden;
  },[discussionEnabled,discussionHiddenIds,visibleEdges,visibleNormalIds,edges,finalFrameRects]);
  const measuredIds = useMemo(() => {
    const frameIds = new Set(visibleEdges.map(edge => edge.relationMessageId));
    return [...visibleNormals.map(message => message.id), ...frameBlocks.filter(frame => (frame.isMerge || frame.hasCardHeader || frame.hasGroupHeader)
      && !discussionHiddenIds.has(frame.relMsgId) && (!props.visibleMessageIds || props.visibleMessageIds.has(frame.relMsgId) || frameIds.has(frame.relMsgId))).map(frame => frame.relMsgId)];
  }, [visibleNormals, visibleEdges, frameBlocks, props.visibleMessageIds,discussionHiddenIds]);
  const virtualBoxes = useMemo(() => {
    const boxes = { ...layout };
    for (const frame of frameBlocks) {
      const rect = finalFrameRects[frame.relMsgId];
      if (!rect) continue;
      if (frame.isMerge || frame.hasCardHeader) boxes[frame.relMsgId] = { ...getMergeCardHeaderRect(rect, measuredWidths[frame.relMsgId]), height: measuredHeights[frame.relMsgId] ?? MERGE_CARD_H };
      else if (frame.hasGroupHeader) boxes[frame.relMsgId] = getGroupHeaderRect(rect, getGroupHeaderHeight(measuredHeights, frame.relMsgId, hiddenFrameHeaderIds.has(frame.relMsgId)?COMPACT_FRAME_HEADER_HEIGHT:GROUP_HEADER_HEIGHT));
    }
    for(const [id,box] of Object.entries(boxes))boxes[id]=frameViews.extent(id,box);
    return boxes;
  }, [layout, finalFrameRects, frameBlocks, measuredHeights, measuredWidths,frameViews,hiddenFrameHeaderIds]);
  const virtualPins = useMemo(() => new Set([lastClickedMessageId, activeTextSelectId, settlementOpenMsgId, props.autoCenterMessageId,...(props.pendingMessageIds??[])]
    .filter((id): id is string => !!id)), [lastClickedMessageId, activeTextSelectId, settlementOpenMsgId, props.autoCenterMessageId,props.pendingMessageIds]);
  const revealGroups = useMemo(() => createMessageJumpGroups(messages, edges, new Map(frameBlocks.map(frame => [frame.relMsgId,
    new Set([...frame.cardIds, ...frame.childRelMsgIds])]))), [messages, edges, frameBlocks]);
  useLayoutEffect(() => {
    if (canvasRef.current) return registerMessageJumpGroups(canvasRef.current, revealGroups);
  }, [revealGroups]);
  const virtual = useVirtualMessageMounts(canvasRef, measuredIds, virtualBoxes, measuredHeights, virtualPins, false, revealGroups, resolveRevealIds);
  const mountedNormals = useMemo(() => visibleNormals.filter(message => virtual.mounted.has(message.id)), [visibleNormals, virtual.mounted]);
  // Contour ridges can cross the viewport even when both endpoint cards are offscreen.
  const terrainSource = props.terrainMode === 'contour' ? visibleNormals : mountedNormals;
  const displayShare = props.terrainMode === 'share';
  const branchTree = useMemo(() => displayShare ? buildBranchReading(normals, layoutEdges, msgMap) : null,
    [displayShare, normals, layoutEdges, msgMap]);
  const guide = props.branchGuide;
  const selectedBranchId = guide?.selection?.canvas === sceneInstance ? guide.selection.id : null;
  const openBranchFromCard: GraphViewProps['onMessageClick'] = (event, id) => {
    if (branchTree?.heights.has(id) && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      guide?.select({canvas: sceneInstance, id});
    }
    onMessageClick(event, id);
  };
  const shareBadge = (id: string) => branchTree && <BranchShareBadge tree={branchTree} id={id}
    partial={guide?.partial ?? true} active={selectedBranchId === id} />;
  const terrainEnabled = Boolean(props.terrainMode && props.terrainMode !== 'off' && !displayShare);
  const terrainCards = useMemo(() => terrainEnabled
    ? terrainSource.filter(message => !effectiveHideMessageIds.has(message.id) && !hiddenTargetIds.has(message.id) && !traceExpandedFrameIds.has(message.id))
    : [], [terrainEnabled, terrainSource, effectiveHideMessageIds, hiddenTargetIds, traceExpandedFrameIds]);
  const visibleBottom = useMemo(() => {
    let bottom = 0;
    for (const [id, box] of [...Object.entries(layout), ...Object.entries(finalFrameRects)]) {
      const visible=frameViews.extent(id,box);
      if (!props.visibleMessageIds || props.visibleMessageIds.has(id)) bottom = Math.max(bottom, visible.y + visible.height);
    }
    for (const region of discussionRegions) if (!props.visibleMessageIds || props.visibleMessageIds.has(region.targetId)) {
      const visible=frameViews.extent(region.targetId,region);bottom=Math.max(bottom,visible.y+visible.height);
    }
    return bottom;
  }, [layout, finalFrameRects, props.visibleMessageIds,frameViews,discussionRegions]);
  const actualCanvasWidth = useMemo(() => {
    let w = canvasWidth;
    for (const [id,box] of [...Object.entries(layout),...Object.entries(finalFrameRects)]){const visible=frameViews.extent(id,box);w=Math.max(w,visible.x+visible.width+canvasRightPad);}
    for (const region of discussionRegions){const visible=frameViews.extent(region.targetId,region);w=Math.max(w,visible.x+visible.width+canvasRightPad);}
    return w;
  }, [canvasWidth, canvasRightPad, layout, finalFrameRects,frameViews,discussionRegions]);
  const actualCanvasHeight = useMemo(() => {
    // Reserve geometry in the layout model, not empty scrollable DOM space.
    // End/scrollbar navigation must reach the mounted boundary and load onward.
    if (props.visibleMessageIds) return visibleBottom + CANVAS_BOTTOM_PAD;
    let h = canvasHeight;
    for (const [id,box] of [...Object.entries(layout),...Object.entries(finalFrameRects)]){const visible=frameViews.extent(id,box);h=Math.max(h,visible.y+visible.height+CANVAS_BOTTOM_PAD);}
    for (const region of discussionRegions){const visible=frameViews.extent(region.targetId,region);h=Math.max(h,visible.y+visible.height+CANVAS_BOTTOM_PAD);}
    return h;
  }, [canvasHeight, layout, finalFrameRects, props.visibleMessageIds, visibleBottom,frameViews,discussionRegions]);
  const anonCorrectedRelMsgIds = useMemo(() => {
    const ids = new Set<string>();
    for (const e of edges) {
      if (e.relationType === 'correct' && !e.proposalOnly && !isBodyCorrection(e, msgMap) && e.from.messageId.startsWith('anon:')) {
        if (msgMap.get(e.to.messageId)?.kind === 'relation') {
          ids.add(e.to.messageId);
        }
      }
    }
    return ids;
  }, [edges, msgMap]);

  const frameDecorationAnchors=useMemo(()=>Object.fromEntries(Object.entries(finalFrameRects).map(([id,rect])=>{
    const type=msgMap.get(id)?.relationType;
    return [id,type==='classify'||type==='summary'
      ?getGroupHeaderRect(rect,getGroupHeaderHeight(measuredHeights,id,hiddenFrameHeaderIds.has(id)?COMPACT_FRAME_HEADER_HEIGHT:undefined)):rect];
  })),[finalFrameRects,msgMap,measuredHeights,hiddenFrameHeaderIds]);
  const labelTextObstacles = useMemo(() => {
    const measured = new Set(measuredIds);
    const headers = frameBlocks.flatMap(frame => measured.has(frame.relMsgId) && virtualBoxes[frame.relMsgId]
      && (frame.isMerge || frame.hasCardHeader || frame.hasGroupHeader) ? [virtualBoxes[frame.relMsgId]] : []);
    for (const region of discussionRegions) {
      if (props.visibleMessageIds && !props.visibleMessageIds.has(region.targetId)) continue;
      headers.push(frameViews.extent(region.targetId, { ...region, height: region.headerHeight }));
      if (!region.collapsed) headers.push(frameViews.extent(region.targetId,
        { ...region, y: region.y + region.height - DISCUSSION_REGION_FOOTER, height: DISCUSSION_REGION_FOOTER }));
    }
    return headers.filter(rect => rect.width > 0 && rect.height > 0);
  }, [measuredIds, frameBlocks, virtualBoxes, discussionRegions, props.visibleMessageIds, frameViews]);
  const overlays = useGraphOverlays({
    reviewVoteGroups:props.reviewVoteGroups,reviewVoteHints:props.reviewVoteHints,
    frameDecorationAnchors,labelObstacles:labelTextObstacles,
    hiddenMessageIds:hiddenRoutingIds,semanticEdges:edges,
    excludedStanceEdges:props.excludedStanceEdges, visibleDecorationIds,
    pendingMeasurements: virtual.pending,
    labelViewport: virtual.viewport, labelRetainedIds: virtual.retained,
    canvasRef, normalIds: visibleNormalIds, msgMap, relationCardMsgIds, cardRefs, colOf, layout, normals: visibleNormals, headerRefs, contentRefs, edges: drawableEdges, messages, isTraceWindow, anonCorrectedRelMsgIds, finalFrameRects, traceExpandedFrameIds, edgesByRelMsg, comparisonSuppressedRelIds, correctedEdgeIdsByRelMsg, textRefs, actualCanvasWidth, actualCanvasHeight,
  });
  edgeNavigationAnchorsRef.current=new Map();
  for(const positioned of overlays.positionedEdges)if(!edgeNavigationAnchorsRef.current.has(positioned.edge.relationMessageId)){
    const label=overlays.labelBboxes[positioned.drawId];
    edgeNavigationAnchorsRef.current.set(positioned.edge.relationMessageId,{
      label:label?{x:label.x-8,y:label.y-6,width:label.width+16+EDGE_LABEL_HINT_GAP+EDGE_HINT_W,height:label.height+12}:undefined,
      start:{x:positioned.start.x-8,y:positioned.start.y-8,width:16,height:16}});
  }
  const { labelBboxes, decorationsByMsgState, relDecByRelMsgState, tagsByRelMsgState } = overlays;
  const summaryLabelObstacles = useMemo(() => [...Object.values(layout), ...Object.values(labelBboxes),
    ...(overlays.decorationObstacles ?? []), ...discussionRegions.map(region => ({ ...region, height: region.headerHeight }))],
    [layout, labelBboxes, overlays.decorationObstacles, discussionRegions]);
  const overlayRetained = useMemo(() => {
    const retained = new Set(virtual.retained);
    // A vote/tag is drawn beside its target. Reveal that decoration even when
    // the relation itself has no card; cached geometry avoids mounting members.
    for (const id of virtual.retained) for (const edge of edgesByRelMsg.get(id) ?? []) {
      retained.add(edge.from.messageId); retained.add(edge.to.messageId);
    }
    return retained;
  }, [virtual.retained, edgesByRelMsg]);
  const { positionedEdges, decorationRectsState, tagDecorationsByMsg, arrangeFrames, groupFrames, inlineBadgesByMsg, decorationToggleRects } = useMemo(() => {
    const keep = (id: string, rect: Rect) => overlayRetained.has(id) || virtual.mounted.has(id) || intersectsViewport(rect, virtual.viewport, 100);
    const mountedCards = new Set(mountedNormals.map(message => message.id));
    const normalIds = new Set(normals.map(message => message.id));
    const edgeIds = new Set(visibleEdges.map(edge => edge.id));
    const relationIds = new Set(visibleEdges.map(edge => edge.relationMessageId));
    // Full geometry is retained for routing. Its existence does not mean the
    // corresponding message has been revealed or mounted yet.
    const hostVisible = (id: string) => normalIds.has(id) ? mountedCards.has(id)
      : !props.visibleMessageIds || props.visibleMessageIds.has(id) || relationIds.has(id);
    return {
      positionedEdges: overlays.positionedEdges.filter(edge => edgeIds.has(edge.edge.id)&&frameConnectionVisible(frameClipFor,edge.edge,edge.start,edge.end)&&keep(edge.edge.relationMessageId, {
        x: Math.min(edge.start.x, edge.ctrl.x, edge.end.x, edge.labelX), y: Math.min(edge.start.y, edge.ctrl.y, edge.end.y, edge.labelY),
        width: Math.max(edge.start.x, edge.ctrl.x, edge.end.x, edge.labelX) - Math.min(edge.start.x, edge.ctrl.x, edge.end.x, edge.labelX),
        height: Math.max(edge.start.y, edge.ctrl.y, edge.end.y, edge.labelY) - Math.min(edge.start.y, edge.ctrl.y, edge.end.y, edge.labelY) })),
      decorationRectsState: overlays.decorationRectsState && Object.fromEntries(Object.entries(overlays.decorationRectsState).filter(([, value]) => hostVisible(value.messageId)&&keep(value.messageId, value.rect))),
      tagDecorationsByMsg: Object.fromEntries(Object.entries(overlays.tagDecorationsByMsg).map(([id, groups]) => [id, groups.filter(group => hostVisible(id)&&keep(id, group.rect))])),
      arrangeFrames: overlays.arrangeFrames.map(frame => ({ ...frame, rect: finalFrameRects[frame.relMsgId] ?? frame.rect })).filter(frame => hostVisible(frame.relMsgId)&&keep(frame.relMsgId, frame.rect)),
      groupFrames: overlays.groupFrames.filter(frame => hostVisible(frame.relMsgId)&&keep(frame.relMsgId, finalFrameRects[frame.relMsgId] ?? frame.rect)),
      inlineBadgesByMsg: new Map([...overlays.inlineBadgesByMsg].map(([id, badges]) => [id, badges.filter(badge => hostVisible(id)&&keep(id, badge.rect))])),
      decorationToggleRects: Object.fromEntries(Object.entries(overlays.decorationToggleRects).filter(([id, rect])=>hostVisible(id)&&keep(id,rect))),
    };
  }, [overlays, overlayRetained, virtual.mounted, virtual.viewport, finalFrameRects,frameClipFor,mountedNormals,normals,visibleEdges,props.visibleMessageIds]);

  useLayoutEffect(() => {
    reportWorkbenchDrawingDuration(performance.now() - renderStartedAt);
    noteWorkbenchDrawingProgress();
  });

  const visibleArrangeFrames = useMemo(() => arrangeFrames.filter(frame => !effectiveHideMessageIds.has(frame.relMsgId)), [arrangeFrames, effectiveHideMessageIds]);
  const renderedGroupFrames = useMemo(() => groupFrames.map(frame => {
    const rect = finalFrameRects[frame.relMsgId];
    return rect ? { ...frame, rect } : frame;
  }), [groupFrames, finalFrameRects]);
  const visibleGroupFrames = useMemo(() => renderedGroupFrames.filter(frame =>
    !effectiveHideMessageIds.has(frame.relMsgId) &&
    (!isTraceWindow || !['classify', 'summary'].includes(frame.relType)
      || traceExpandedFrameIds.has(frame.relMsgId)),
  ), [renderedGroupFrames, effectiveHideMessageIds, isTraceWindow, traceExpandedFrameIds]);
  const selectableCards = useMemo(() => {
    const cards: SelectableCard[] = [];
    if (!props.bulkSelection) return cards;
    const ids = new Set(visibleNormalIds.filter(id => !effectiveHideMessageIds.has(id)
      && !hiddenTargetIds.has(id) && !traceExpandedFrameIds.has(id)));
    // An expanded container contributes its visible header. Its outline can
    // surround many independently selectable cards.
    for (const frame of visibleGroupFrames) {
      const hasHeader = (frame.relType === 'classify' || frame.relType === 'summary') && !hiddenFrameHeaderIds.has(frame.relMsgId);
      if (hasHeader || frame.relType === 'merge') ids.add(frame.relMsgId);
    }
    for (const frame of visibleArrangeFrames) if (cardFrameIds.has(frame.relMsgId)) ids.add(frame.relMsgId);
    for (const id of ids) {
      const message = msgMap.get(id), box = virtualBoxes[id];
      if (message && box?.width > 0 && box.height > 0) cards.push({ message, box });
    }
    return cards;
  }, [props.bulkSelection, visibleNormalIds, effectiveHideMessageIds, hiddenTargetIds, traceExpandedFrameIds,
    visibleGroupFrames, hiddenFrameHeaderIds, visibleArrangeFrames, cardFrameIds, msgMap, virtualBoxes]);
  // All frame types share one paint order. An opaque outer fill must precede
  // its descendants, including arrangements nested inside other arrangements.
  const visibleFrameVisuals = useMemo(() => [
    ...visibleArrangeFrames.map(frame => ({ type: 'arrange' as const, frame })),
    ...visibleGroupFrames.map(frame => ({ type: 'group' as const, frame })),
  ].sort((a, b) => (frameDepthMap.get(a.frame.relMsgId) ?? 0) - (frameDepthMap.get(b.frame.relMsgId) ?? 0)),
  [visibleArrangeFrames, visibleGroupFrames, frameDepthMap]);

  const relatedCatalog = useMemo(() => new Map((props.relatedMessages ?? messages).map(message => [message.id, message])), [props.relatedMessages, messages]);
  const relatedConnections = useMemo(() => {
    if (!props.relatedEdges?.length && !crossCanvasRelations?.size) return;
    // Use the whole displayed layer. Virtual mounting and scrolling do not change
    // which records already have a presentation on this canvas.
    const visibleIds = new Set(visibleNormalIds.filter(id => layout[id] && !effectiveHideMessageIds.has(id)
      && !hiddenTargetIds.has(id) && !traceExpandedFrameIds.has(id)));
    const visibleEdgeRecords = new Set(visibleEdges.map(edge => edge.relationMessageId));
    const displayedFrame = (id: string) => !effectiveHideMessageIds.has(id) && !discussionHiddenIds.has(id)
      && (!props.visibleMessageIds || props.visibleMessageIds.has(id) || visibleEdgeRecords.has(id));
    for (const frame of overlays.groupFrames) {
      if (displayedFrame(frame.relMsgId) && (!isTraceWindow || !['classify', 'summary'].includes(frame.relType)
        || traceExpandedFrameIds.has(frame.relMsgId))) visibleIds.add(frame.relMsgId);
    }
    for (const frame of overlays.arrangeFrames) if (displayedFrame(frame.relMsgId)) visibleIds.add(frame.relMsgId);
    const renderedEdges = overlays.positionedEdges.map(positioned => positioned.edge);
    for (const edge of renderedEdges) visibleIds.add(edge.relationMessageId);
    for (const id of visibleDecorationIds) {
      if (!visibleIds.has(id)) continue;
      for (const badge of overlays.inlineBadgesByMsg.get(id) ?? []) {
        for (const record of badge.relMsgIds ?? [badge.relMsgId]) visibleIds.add(record);
      }
      for (const group of overlays.tagDecorationsByMsg[id] ?? []) for (const record of group.relMsgIds) visibleIds.add(record);
      for (const tag of overlays.tagsByRelMsgState.get(id) ?? []) visibleIds.add(tag.relMsgId);
    }
    for (const id of visibleDecorationIds) {
      if (!visibleIds.has(id)) continue;
      const votes = overlays.relDecByRelMsgState.get(id);
      if (votes) for (const record of [...votes.agreeRelMsgIds, ...votes.disagreeRelMsgIds]) visibleIds.add(record);
      for(const badge of overlays.edgeReviewBadges.get(id)??[])for(const vote of badge.group?.votes??[])visibleIds.add(vote.id);
    }
    for (const edge of edges) {
      if (visibleIds.has(edge.to.messageId) && visibleDecorationIds.has(edge.to.messageId)
        && overlays.decorationRectsState?.[`${edge.to.messageId}::${edge.relationType}`]) visibleIds.add(edge.relationMessageId);
    }
    if (props.relatedEdges) return deriveCrossCanvasRelations({ edges: props.relatedEdges, visibleMessageIds: visibleIds,
      representedRecordIds: summaryProjection.hiddenRecordIds, renderedEdges });
    const representedRecordIds = new Set([...visibleIds, ...summaryProjection.hiddenRecordIds]);
    const filtered = new Map<string, CrossCanvasRelationGroups>();
    for (const [id, groups] of crossCanvasRelations ?? []) {
      const missing = filterCrossCanvasRelations(groups, representedRecordIds);
      if (missing) filtered.set(id, missing);
    }
    return filtered;
  }, [props.relatedEdges, props.visibleMessageIds, visibleNormalIds, layout, effectiveHideMessageIds, hiddenTargetIds, traceExpandedFrameIds,
    visibleEdges, discussionHiddenIds, overlays, isTraceWindow, visibleDecorationIds, edges, summaryProjection, crossCanvasRelations]);
  const relatedHighlightedMessageIds = useMemo(() => new Set([...(props.highlightedMessageIds ?? []), ...(props.locatedMessageIds ?? [])]), [props.highlightedMessageIds, props.locatedMessageIds]);
  const renderRelatedConnections = (messageId: string) => <CrossCanvasRelatedMessages groups={relatedConnections?.get(messageId)}
    messages={relatedCatalog} selectedUnits={draftUnits} highlightedMessageIds={relatedHighlightedMessageIds}
    onView={viewRelatedRelation} />;

  const draftWholeIds = useMemo(() => new Set(draftUnits
    .filter(unit => isWholeMessageSelection(unit, unit.messageId)).map(unit => unit.messageId)), [draftUnits]);
  const selectedMessageIds = useMemo(() => new Set([
    ...draftWholeIds,
    ...(lastClickedMessageId ? [lastClickedMessageId] : []),
  ]), [draftWholeIds, lastClickedMessageId]);

  useLayoutEffect(() => {
    // Disabled debug geometry must not enqueue state updates during drawing.
    if (!SHOW_SELECTED_ACTUAL_RECTS) return;
    const canvasEl = canvasRef.current;
    if (!canvasEl) return;
    const canvasRect = canvasEl.getBoundingClientRect();
    const scaleX = canvasEl.offsetWidth > 0 ? canvasRect.width / canvasEl.offsetWidth : 1;
    const scaleY = canvasEl.offsetHeight > 0 ? canvasRect.height / canvasEl.offsetHeight : 1;
    const next: Record<string, Rect> = {};
    const toCanvasRect = (rect: DOMRect): Rect => ({
      x: (rect.left - canvasRect.left) / scaleX,
      y: (rect.top - canvasRect.top) / scaleY,
      width: rect.width / scaleX,
      height: rect.height / scaleY,
    });
    for (const messageId of selectedMessageIds) {
      const element = cardRefs.current[messageId];
      const actualRect = element?.getBoundingClientRect();
      let selectedRect = actualRect && actualRect.width > 1 && actualRect.height > 1
        ? toCanvasRect(actualRect)
        : undefined;
      const selectedFrame = visibleGroupFrames.find(frame => frame.relMsgId === messageId);
      const frameRect = selectedFrame?.rect ?? (selectedFrame ? finalFrameRects[messageId] : undefined);
      selectedRect = unionLayoutRects(selectedRect, frameRect);
      if (selectedRect) next[messageId] = selectedRect;
    }
    setSelectedActualRects(prev => {
      const prevIds = Object.keys(prev);
      const nextIds = Object.keys(next);
      if (prevIds.length === nextIds.length && nextIds.every(id => {
        const before = prev[id];
        const after = next[id];
        return before && Math.abs(before.x - after.x) < 0.5 && Math.abs(before.y - after.y) < 0.5
          && Math.abs(before.width - after.width) < 0.5 && Math.abs(before.height - after.height) < 0.5;
      })) return prev;
      return next;
    });
  }, [selectedMessageIds, visibleGroupFrames, finalFrameRects, layout, actualCanvasWidth, actualCanvasHeight, measuredHeights]);

  useLayoutEffect(() => {
    if (!props.autoCenterMessageId) return;
    const target = cardRefs.current[props.autoCenterMessageId];
    if (!target) return;
    const task = startPositioning();
    task.run(() => {
      target.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'center' });
      task.complete();
    });
  }, [props.autoCenterMessageId, layout, startPositioning]);

  // Map: target relation-message ID → [{corrRelMsgId, srcMsgId}] for CORRECT relations targeting relation messages.
  // Used to embed correction badge in the target relation's hit area.
  const correctedRelMsgTargets = useMemo(() => {
    const map = new Map<string, Array<{corrRelMsgId: string; srcMsgId: string}>>();
    for (const e of edges) {
      if (e.relationType !== 'correct' || isBodyCorrection(e, msgMap)) continue;
      const targetId = e.to.messageId;
      if (msgMap.get(targetId)?.kind !== 'relation') continue;
      const arr = map.get(targetId) ?? [];
      arr.push({ corrRelMsgId: e.relationMessageId, srcMsgId: e.from.messageId });
      map.set(targetId, arr);
    }
    return map;
  }, [edges, msgMap]);

  // Set of relation-message IDs that are targeted by a CORRECT relation with an anon: source
  // (i.e. correction with no replacement relation). These are displayed as a blank label with
  // only the correction badge visible — the original arrow and text are hidden.

  // Map: new relation-message ID (source of CORRECT) → [{corrRelMsgId, targetRelMsgId}]
  // for CORRECT relations where both source and target are relation messages.
  // Used to show a correction badge on the replacement relation's edge label.
  const correctionSrcByNewRelMsg = useMemo(() => {
    const map = new Map<string, Array<{corrRelMsgId: string; targetRelMsgId: string}>>();
    for (const e of edges) {
      if (e.relationType !== 'correct' || e.proposalOnly) continue;
      const srcId = e.from.messageId;
      if (srcId.startsWith('anon:')) continue;
      if (msgMap.get(srcId)?.kind !== 'relation') continue;
      const targetId = e.to.messageId;
      if (msgMap.get(targetId)?.kind !== 'relation') continue;
      const arr = map.get(srcId) ?? [];
      arr.push({ corrRelMsgId: e.relationMessageId, targetRelMsgId: targetId });
      map.set(srcId, arr);
    }
    return map;
  }, [edges, msgMap]);


  function isEdgeLabelFragSel(relId:string,edgeId:string) {
    return draftUnits.some(x=>unitEquals(x,{messageId:relId,selection:{kind:"edge",edgeId}}));
  }
  function skinForMessage(id:string) { return stakeAppearanceAttributes(stakeCounts?.[id]); }
  function skinForGroup(ids:readonly string[] = []) { return groupStakeAppearanceAttributes(ids, stakeCounts); }
  function hasNestedReviews(ids:readonly string[]){
    return ids.some(id=>overlays.edgeReviewBadges.has(id));
  }
  function renderNestedReviews(ids:readonly string[],hostId:string,left:number,top:number,edgeId?:string){
    const open=ids.filter(id=>visibleDecorationIds.has(id)&&overlays.edgeReviewBadges.has(id));
    if(!open.length)return null;
    return <div data-rel-overlay="true" data-frame-edge-id={edgeId} style={{position:'absolute',left,top,zIndex:15,display:'flex',gap:6,alignItems:'flex-start',whiteSpace:'nowrap'}}>
      {open.map(id=><span key={id} data-review-host={id} role="group" aria-label={t('消息 {0} 的审核投票', id)}
        style={{display:'inline-flex',alignItems:'flex-start',gap:3}}>
        {ids.length>1&&<span style={{fontSize:10}} title={id}>{msgMap.get(id)?.author} · {id.slice(0,8)}</span>}
        <span style={{display:'flex',flexDirection:'column',gap:TAG_V_GAP}}>
        {overlays.edgeReviewBadges.get(id)!.map(badge=>badge.group
          ?<ReviewVoteBadge key={badge.group.verdict} group={badge.group} onOpen={props.onOpenReviewVotes} style={{width:badge.width,height:TAG_H}}
            data-jump-visual-msgids={`${hostId} ${id}`} data-frame-edge-id={edgeId} pending={badge.group.votes.some(vote=>props.pendingMessageIds?.includes(vote.id))}/>
          :<ReviewVoteLoadStatus key="load" targetId={id} label={badge.label} onLoad={props.onExpandDecorations}
            data-jump-visual-msgids={`${hostId} ${id}`} data-frame-edge-id={edgeId} style={{fontSize:11}}/>)}
        </span>
      </span>)}
    </div>;
  }
  function isRelWholeSel(relId:string) {
    return draftWholeIds.has(relId);
  }

  function isDecorationSelected(relId:string, kind:"agree"|"disagree") {
    const decoration = relDecByRelMsgState.get(relId);
    const selectedIds = kind === "agree" ? decoration?.agreeRelMsgIds : decoration?.disagreeRelMsgIds;
    return selectedIds?.some(isRelWholeSel) ?? false;
  }

  function renderContent(message: DemoMessage, partId?: string) {
    const fontSize = getMessageProminence(message).cssFontSize;
    const part = message.parts?.find(candidate => candidate.id === partId);
    const text = part?.type === 'text' ? part.text : part?.type === 'web' ? part.excerpt : part?.type === 'code' ? part.source : displayBody(message);
    const hints = typeof readingLinks === 'object' ? readingLinks.linksForMessage(message.id) : undefined;
    const display = (content: React.ReactNode) => readingLinks && part?.type !== 'code' ? renderReadingTextLinks(content, text, hints) : content;
    const targets = extractTextTargetsForMessage(message.id, edges, partId, message.revision);
    if (!targets.length) return <pre style={{margin:0,whiteSpace:"pre-wrap",overflowWrap:"anywhere",fontFamily:part?.type==="code"?"Menlo, Monaco, Consolas, monospace":"var(--font-reading)",lineHeight: 'var(--message-leading)',fontSize}}>{display(text)}</pre>;
    const validItems = targets
      .filter(t => t.start >= 0 && t.start + t.len <= text.length && t.len > 0)
      .map(t => ({ start: t.start, end: t.start + t.len, relationType: t.relationType, edgeId: t.edgeId }));
    const tree = buildAnnoTree(validItems);
    const nodes = renderAnnoNodes(
      text,
      tree,
      0,
      text.length,
      0,
      message.id,
      (id, start, len, fragment) => partId
        ? draftUnits.some(unit => unit.messageId === id && unit.reference?.partId === partId
          && (unit.reference.revision === undefined || unit.reference.revision === (message.revision ?? 1))
          && unit.reference.range?.start === start && unit.reference.range.end === start + len)
        : isFragmentSelected(id, start, len, fragment),
      (id, start, len, fragment) => partId
        ? window.dispatchEvent(new CustomEvent(PART_SELECTION_EVENT, { detail: { reference: { messageId: id, revision: message.revision ?? 1, partId, range: { start, end: start + len } }, label: fragment } }))
        : onFragmentAnchorClick?.(id, start, len, fragment),
      (_id, start, len, relationType) => targets.some(target => target.start === start && target.len === len
        && target.relationType === relationType && annotationTargetFragmentHints.has(target.edgeId))
    );
    return <pre style={{margin:0,whiteSpace:"pre-wrap",overflowWrap:"anywhere",fontFamily:part?.type==="code"?"Menlo, Monaco, Consolas, monospace":"var(--font-reading)",lineHeight: 'var(--message-leading)',fontSize}}>{display(nodes)}</pre>;
  }

  function renderCorrectionRecords(messageId: string) {
    const records = [...new Set((correctionsByTargetMsgId.get(messageId) ?? []).map(record => record.relMsgId))];
    if (!records.length) return null;
    const latest = records[records.length - 1];
    const entry = correctionVersionsByTargetMsgId.get(messageId);
    const active = records.filter(id => {
      const version = entry?.versions.find(candidate => candidate.correctionId === id);
      return version ? version.valid && !version.conflicted : !invalidCorrectionIds?.has(id);
    }).length;
    return <span style={{display:'inline-flex',alignItems:'center'}}><span data-skin-selected={isRelWholeSel(latest)} {...skinForMessage(latest)} data-msgid={latest} data-jump-msgids={records.join(' ')} data-rel-overlay="true"
      data-skin-decoration="correct" title={t('更正关系：{0}；共{1}次更正，单击对比原文与当前正文，双击查看历史', latest, records.length)}
      onClick={event => { event.stopPropagation(); onInlineBadgeClick?.(event, latest); }}
      onDoubleClick={event => { event.stopPropagation(); onInlineBadgeDoubleClick?.(event, latest); }}
      style={{background:isRelWholeSel(latest)?'var(--surface-fbbf24)':'var(--surface-rgba-170-110-0-0-9)',color:isRelWholeSel(latest)?'var(--ink-111827)':'var(--ink-fff)',
        borderRadius:3,fontSize:9,padding:'0 4px',fontWeight:600,cursor:'pointer',pointerEvents:'auto',
        whiteSpace:'nowrap',userSelect:'none',opacity:active ? 1 : 0.45}}>{t('✏更正 {0}/{1}', active, records.length)}</span></span>;
  }

  const homeRoleLabel = (messageId: string) => {
    if (props.homeMatchIds?.has(messageId)) return t('命中');
    const role = props.homeContextRoleByMessageId?.get(messageId);
    return role === 'source' ? t('来源') : role === 'target' ? t('目标') : role === 'source-target' ? t('来源/目标') : props.homeReasonByMessageId?.has(messageId) ? t('上下文') : null;
  };
  const canvas=(
    <div ref={canvasRef} className={props.bulkSelection ? 'graph-box-select-canvas' : undefined} data-jump-canvas="true" data-discussion-layout={discussionEnabled||undefined} data-scene-instance={sceneInstance} data-layout-revision={sceneRevision.current.revision} style={{position:"relative",width:actualCanvasWidth,height:actualCanvasHeight,zIndex:0}}
      onDoubleClick={e=>{const t=e.target as HTMLElement;if(!canvasRef.current)return;if(t.closest&&(t.closest("[data-msgid]")||t.closest("svg")||t.closest('[title^="relation="]')||t.closest("[data-rel-overlay]")))return;onCanvasBlankClick?.();}}>
      {props.visibleMessageIds && <div data-message-window-boundary="true" aria-hidden="true" style={{ position: 'absolute', top: visibleBottom, left: 0, height: 1, width: 1 }} />}
      {branchTree && guide?.dock && selectedBranchId && branchTree.heights.has(selectedBranchId) &&
        <BranchReadingGuide dock={guide.dock} tree={branchTree} id={selectedBranchId} partial={guide.partial} catalog={msgMap}
          onSelect={id => guide.select({canvas: sceneInstance, id})} onLocate={() => guide.locate(selectedBranchId)}
          onClose={() => { guide.select(null); cardRefs.current[selectedBranchId]?.focus({preventScroll: true}); }} />}
      {props.terrainMode && props.terrainMode !== 'off' && props.terrainMode !== 'share' && <DiscussionTerrainCanvas
        mode={props.terrainMode} interval={props.terrainInterval} replay={props.terrainReplay}
        width={actualCanvasWidth} height={actualCanvasHeight} graph={frameViews}
        messages={normals} edges={layoutEdges} catalog={msgMap} visible={terrainCards} />}
      <DiscussionSummaries summaries={summaryProjection.summaries.filter(summary => (!props.visibleMessageIds || props.visibleMessageIds.has(summary.region.targetId))
        && !hiddenDiscussionSummaries.has(summary.region.key) && intersectsViewport(summary.region, virtual.viewport, 100))}
        boxes={{...finalFrameRects,...layout}} labelObstacles={summaryLabelObstacles} messages={relatedCatalog} selectedUnits={draftUnits} highlightedMessageIds={relatedHighlightedMessageIds}
        onView={viewRelatedRelation} hiddenRelationIds={hiddenSummarizedRelationIds} onToggleRelationVisibility={toggleDiscussionRelation}
        clipFor={frameViews.clipFor} width={actualCanvasWidth} height={actualCanvasHeight}/>
      <div data-graph-cards="true" style={{position:"absolute",left:0,top:0,width:actualCanvasWidth,height:actualCanvasHeight}}>
        {props.bulkSelection && <GraphBoxSelection cards={selectableCards} selection={props.bulkSelection} />}
        {mountedNormals.map(msg=><div key={msg.id} aria-hidden={!virtual.isOnscreen(msg.id) || undefined}
          style={{ visibility: virtual.isOnscreen(msg.id) ? undefined : 'hidden', pointerEvents: virtual.isOnscreen(msg.id) ? undefined : 'none' }}>{(() => {
          const box=layout[msg.id]; if(!box) return null;
          const prominence = getMessageProminence(msg);
          if (effectiveHideMessageIds.has(msg.id) || traceExpandedFrameIds.has(msg.id)) return null;
          // Hidden targets: corrected targets (replaced by correction source) and
          // summarized targets (covered by summary card). Chained sources remain visible.
          if (hiddenTargetIds.has(msg.id)) return null;
          const isContainer = ['classify', 'summary', 'merge', 'arrange'].includes(msg.relationType ?? '');
          const memberCounts = isContainer ? props.getMemberCounts?.(msg.id) : undefined;

          // CLASSIFY relation messages are shown as classification cards on the main canvas.
          // SUMMARY messages fall through to normal card rendering below.
          if (msg.kind === "relation" && classifyRelMsgIds.has(msg.id)) {
            const targetCount = memberCounts?.total;
            const classificationTitle = getOrganizationTitle(msg, targetCount);
            const relatedJoinRelations = joinRelationsByTarget?.get(msg.id) ?? [];
            const outgoingJoinRelations = joinRelationsBySource?.get(msg.id) ?? [];
            const isWhole = draftWholeIds.has(msg.id);
            const isActive = lastClickedMessageId === msg.id;
            const isClassificationStanceTarget = stanceHighlight?.stanceMsgId === msg.id;
            return <ClassificationCard key={msg.id} msg={msg} selectedUnits={draftUnits} box={box} targetCount={targetCount} title={classificationTitle}
              canEnter={props.containerEntryEnabled!==false&&!traceFrameIds.has(msg.id)}
              directMemberCount={memberCounts?.direct}
              correctionRecords={renderCorrectionRecords(msg.id)}
              activeText={activeTextSelectId === msg.id} isWhole={isWhole} isActive={isActive} isStanceTarget={isClassificationStanceTarget}
              homeLabel={homeRoleLabel(msg.id)} homeReason={props.homeReasonByMessageId?.get(msg.id)} stakes={stakeCounts?.[msg.id]}
              relatedJoinRelations={relatedJoinRelations} outgoingJoinRelations={outgoingJoinRelations}
              relatedMessages={<><RelatedMessages rows={relatedByTarget.get(msg.id)} selectedUnits={draftUnits} onNavigate={props.onRelatedMessageNavigate??onNavigateToMessage}/>{renderRelatedConnections(msg.id)}{shareBadge(msg.id)}</>}
              isJoinEffective={isJoinEffective}
              cardRef={el => { cardRefs.current[msg.id] = el; }} headerRef={el => { headerRefs.current[msg.id] = el; }} contentRef={el => { contentRefs.current[msg.id] = el; }}
              onMessageClick={openBranchFromCard} onMessageDoubleClick={onMessageDoubleClick} onMessageMouseDown={onMessageMouseDown} onMessageMouseUp={onMessageMouseUp}
              onTextMouseUp={onTextMouseUp} onSettlementToggleTruth={onSettlementToggleTruth} onSettlementToggleValue={onSettlementToggleValue}
              onJoinFilterClick={onJoinFilterClick} settlementOpenMsgId={settlementOpenMsgId} settlementOpenType={settlementOpenType} />;
          }

          const isWhole = draftWholeIds.has(msg.id);
          const isCorrectableRelation = msg.kind === 'relation'
            && isCardMessage(msg);
          const isText=activeTextSelectId===msg.id&&(msg.kind==="normal" || isCorrectableRelation);
          const corrBadges = correctionsByTargetMsgId.get(msg.id) ?? [];
          const uniqueCorrBadges = Array.from(new Map(corrBadges.map(b => [b.relMsgId, b])).values());
          const correctionBadge = uniqueCorrBadges[uniqueCorrBadges.length - 1];
          const correctionCount = uniqueCorrBadges.length;
          const correctionBadgeJumpIds = uniqueCorrBadges.map(b => b.relMsgId).join(' ');
          const versionState = correctionVersionsByTargetMsgId.get(msg.id);
          const validCorrectionIds = new Set(
            versionState?.versions
              .filter(version => version.valid && !version.conflicted)
              .map(version => version.correctionId) ?? [],
          );
          for (const badge of uniqueCorrBadges) {
            const correction = msgMap.get(badge.relMsgId) ?? correctionMessagesById.get(badge.relMsgId);
            if (correction?.relationPayload?.correctionKind === 'WIDTH'
              && !(invalidCorrectionIds ? invalidCorrectionIds.has(correction.id) : correction.state?.suppressed)) validCorrectionIds.add(correction.id);
          }
          const validCorrectionCount = uniqueCorrBadges.filter(b => validCorrectionIds.has(b.relMsgId)).length;
          const correctionBadgeOpacity = validCorrectionCount === 0 ? 0.45 : 1;
          const correctionBadgeLabel = t('✏更正 {0}/{1}', validCorrectionCount, correctionCount);

          // Phase 5: Stance path highlighting
          const isStanceTarget = stanceHighlight?.stanceMsgId === msg.id;
          const isStanceEvidence = stanceHighlight?.evidenceMsgIds.includes(msg.id) ?? false;
          const stanceBorder = isStanceTarget
            ? '2px solid var(--line-f59e0b)'
            : isStanceEvidence
              ? '1px solid var(--line-rgba-245-158-11-0-6)'
              : undefined;
          const stanceShadow = isStanceTarget
            ? '0 0 16px var(--shadow-rgba-245-158-11-0-35), 0 4px 10px var(--shadow-rgba-0-0-0-0-5)'
            : isStanceEvidence
              ? '0 0 8px var(--shadow-rgba-245-158-11-0-18), 0 4px 10px var(--shadow-rgba-0-0-0-0-5)'
              : undefined;
          const stanceBg = isStanceTarget
            ? 'var(--surface-2a2410)'
            : isStanceEvidence
              ? 'var(--surface-242015)'
              : undefined;

          // Kind-based styling for governance / code / settlement messages
          const kindMeta = (() => {
            const label = getMessageTypeLabel(msg);
            if (msg.kind === 'join') return { color: 'var(--ink-a78bfa)', label, bg: 'var(--surface-rgba-167-139-250-0-08)' };
            if (msg.kind === 'governance') return { color: 'var(--ink-f59e0b)', label, bg: 'var(--surface-rgba-245-158-11-0-08)' };
            if (msg.kind === 'code')        return { color: 'var(--ink-14b8a6)', label, bg: 'var(--surface-rgba-20-184-166-0-08)' };
            if (msg.kind === 'operations')  return { color: 'var(--ink-06b6d4)', label, bg: 'var(--surface-rgba-6-182-212-0-08)' };
            if (msg.kind === 'relation' && msg.relationType === 'delegation') {
              return { color: 'var(--ink-f97316)', label, bg: 'var(--surface-rgba-249-115-22-0-1)' };
            }
            if (msg.kind === 'round') {
              const isValue = (msg as any).roundPayload?.settlementType === 'VALUE';
              return isValue
                ? { color: 'var(--ink-fcd34d)', label, bg: 'var(--surface-rgba-252-211-77-0-08)' }
                : { color: 'var(--ink-a5b4fc)', label, bg: 'var(--surface-rgba-165-180-252-0-08)' };
            }
            if (msg.kind === 'round_result') {
              const isValue = (msg as any).roundPayload?.settlementType === 'VALUE';
              return isValue
                ? { color: 'var(--ink-f59e0b)', label, bg: 'var(--surface-rgba-245-158-11-0-12)' }
                : { color: 'var(--ink-818cf8)', label, bg: 'var(--surface-rgba-129-140-248-0-12)' };
            }
            if (msg.kind === 'relation' && msg.relationType === 'summary') return { color: 'var(--ink-34d399)', label, bg: 'var(--surface-rgba-52-211-153-0-08)' };
            if (msg.kind === 'relation') return { color: 'var(--ink-c4b5fd)', label, bg: 'var(--surface-rgba-196-181-253-0-08)' };
            if (msg.kind === 'normal') return { color: 'var(--ink-94a3b8)', label, bg: 'var(--surface-rgba-148-163-184-0-08)' };
            return null;
          })();
          const kindBorder = kindMeta ? `3px solid ${kindMeta.color}` : undefined;
          const kindBg = kindMeta ? kindMeta.bg : undefined;
          const isRelationCard = msg.kind !== 'normal';
          const surfaceBorder = isRelationCard ? `1px dashed color-mix(in srgb, ${kindMeta?.color ?? 'var(--line-a78bfa)'} 53.33%, transparent)` : '1px solid var(--line-444)';
          const joinStatus = joinStatusByMessage?.get(msg.id);
          const joinPresentation = joinStatus ? getJoinStatusPresentation(joinStatus, props.joinEffectSourcesByMessage?.get(msg.id), perspectiveName) : undefined;
          const joinIsInvalid = !!joinStatus && joinStatus !== 'valid';

          return (
            <div key={msg.id} data-msgid={msg.id} className="themed-message" {...skinForMessage(msg.id)} data-skin-type={msg.relationType ?? msg.kind} data-skin-carrier="content" data-stance-highlight={isStanceTarget ? "target" : isStanceEvidence ? "evidence" : undefined} data-message-kind={msg.kind} data-active-text={isText || undefined} data-whole-selected={isWhole || undefined} data-message-presentation={isRelationCard ? 'relation' : 'text'} ref={el=>{cardRefs.current[msg.id]=el;}}
              data-reader-preview={msg.readerPreview} role="group" tabIndex={0}
              aria-label={msg.readerPreview ? t('待发布的消息') : t('消息 {0}，{1}', msg.id, isWhole ? t('已选中') : t('未选中'))}
              aria-keyshortcuts="Enter Space Shift+Enter" onKeyDown={activateMessageFromKeyboard}
              onClick={e=>openBranchFromCard(e,msg.id)} onDoubleClick={e=>onMessageDoubleClick(e,msg.id)}
              onMouseDown={e=>onMessageMouseDown?.(e,msg.id)} onMouseUp={e=>onMessageMouseUp?.(e,msg.id)}
              style={{position:"absolute",zIndex:isWhole||isText?GRAPH_SELECTED_CARD_LAYER:GRAPH_CARD_LAYER,left:box.x,top:box.y,width:box.width,boxSizing:"border-box",backgroundColor:isWhole?"var(--surface-5b4100)":stanceBg||kindBg||"var(--surface-1f1f1f)",backgroundImage:prominence.backgroundImage,...prominence.variables,borderRadius:isRelationCard?3:8,borderTop:stanceBorder||(isText?"2px dashed var(--line-0b84ff)":isWhole?"2px solid var(--line-fbbf24)":surfaceBorder),borderRight:stanceBorder||(isText?"2px dashed var(--line-0b84ff)":isWhole?"2px solid var(--line-fbbf24)":surfaceBorder),borderBottom:stanceBorder||(isText?"2px dashed var(--line-0b84ff)":isWhole?"2px solid var(--line-fbbf24)":surfaceBorder),borderLeft:stanceBorder||(isText?"2px dashed var(--line-0b84ff)":isWhole?"2px solid var(--line-fbbf24)":kindBorder??surfaceBorder),padding:isRelationCard?"9px 12px":"12px 16px",boxShadow:stanceShadow||(isText?"0 6px 18px var(--shadow-rgba-11-132-255-0-06)":isWhole?prominence.boxShadow:prominence.boxShadow||"none"),display:"flex",flexDirection:"column",gap:8,cursor:"pointer",outline:isWhole?"none":lastClickedMessageId===msg.id?"1px dashed var(--line-0b84ff)":"none",userSelect:activeTextSelectId===msg.id?"text":"auto"}}>
              <SkinOrnament />
              {/* Correction badges: for text messages, shown centered in the same header row as author/msgId */}
              <CardWidthHandle messageId={msg.id} />
              <div className="message-card-header" data-card-header="true" ref={el=>{headerRefs.current[msg.id]=el;}} style={{fontSize:11,opacity:0.85}}>
              <div className="message-card-header-row" data-card-header-content="true" style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12,width:'max-content',minWidth:'100%',whiteSpace:'nowrap'}}>
                <div className="message-card-type-group" style={{flexShrink:0,display:"flex",alignItems:"center",gap:4}}>
                  <FoldButton message={msg}/>
          {/* For non-text (relation) messages, keep badges left-aligned in header */}
                  {msg.kind!=="normal" && correctionBadge && (
                    <div key={`corr-hdr-${correctionBadge.relMsgId}`}
                      data-skin-selected={isRelWholeSel(correctionBadge.relMsgId)} {...skinForMessage(correctionBadge.relMsgId)} data-msgid={correctionBadge.relMsgId} data-jump-msgids={correctionBadgeJumpIds} data-rel-overlay="true"
                      onClick={ev=>{ev.stopPropagation();onInlineBadgeClick?.(ev,correctionBadge.relMsgId);}}
                      onDoubleClick={ev=>{ev.stopPropagation();onInlineBadgeDoubleClick?.(ev,correctionBadge.relMsgId);}}
                      data-skin-decoration="correct" title={t('更正关系：{0}；共{1}次更正，单击对比原文与当前正文，双击查看历史', correctionBadge.relMsgId, correctionCount)}
                      style={{background:isRelWholeSel(correctionBadge.relMsgId)?"var(--surface-fbbf24)":"var(--surface-rgba-170-110-0-0-9)",
                        color:isRelWholeSel(correctionBadge.relMsgId)?"var(--ink-111827)":"var(--ink-fff)",borderRadius:3,fontSize:9,padding:"0 4px",fontWeight:600,
                        cursor:"pointer",pointerEvents:"auto",
                        border:isRelWholeSel(correctionBadge.relMsgId)?"2px solid var(--line-fbbf24)":"1px solid var(--line-rgba-255-255-255-0-15)",
                        boxShadow:isRelWholeSel(correctionBadge.relMsgId)?"0 1px 4px var(--shadow-rgba-251-191-36-0-35)":"none",
                        whiteSpace:"nowrap",userSelect:"none",flexShrink:0,opacity:correctionBadgeOpacity}}>
                      {correctionBadgeLabel}
                    </div>
                  )}
                  <StakeTierBadge counts={stakeCounts?.[msg.id]} />
                  {kindMeta && (
                    <MessageElement data-skin-type-label="true" label={kindMeta.label} style={{fontSize:10,fontWeight:700,padding:"2px 6px",borderRadius:4,background:isWhole?"var(--surface-fbbf24)":`color-mix(in srgb, ${kindMeta.color} 13.33%, transparent)`,color:isWhole?"var(--ink-111827)":kindMeta.color,lineHeight:"16px",border:isWhole?"1px solid var(--line-fbbf24)":`1px solid color-mix(in srgb, ${kindMeta.color} 26.67%, transparent)`}}>
                      <ThemeLabel text={kindMeta.label} />
                    </MessageElement>
                  )}
                  <MessageTypeDetails message={msg} />
                  <GitCommentHistory message={msg} />
                  <HomeFilterBadge label={homeRoleLabel(msg.id)} reason={props.homeReasonByMessageId?.get(msg.id)}/>
                  <MessageCardSelfStake message={msg} />
                  <SpeakerTitle message={msg} withName />
                  <WorkbenchInvitation message={msg} selectedUnits={draftUnits} />
                  <PerspectiveNote message={msg} />
                </div>
                {/* The badge opens the complete correction history; votes belong to each history record. */}
                {msg.kind==="normal" && correctionBadge && (
                  <div style={{flexShrink:0,display:"flex",justifyContent:"center",gap:4,flexWrap:"wrap"}}>
                    {(() => {
                      const b = correctionBadge;
                      return (
                        <div key={`corr-hdr-${b.relMsgId}`} style={{display:'inline-flex',alignItems:'center',gap:4,flexShrink:0,whiteSpace:'nowrap'}}>
                          <div
                            data-skin-selected={isRelWholeSel(b.relMsgId)} {...skinForMessage(b.relMsgId)} data-msgid={b.relMsgId} data-jump-msgids={correctionBadgeJumpIds} data-rel-overlay="true"
                            onClick={ev=>{ev.stopPropagation();onInlineBadgeClick?.(ev,b.relMsgId);}}
                            onDoubleClick={ev=>{ev.stopPropagation();onInlineBadgeDoubleClick?.(ev,b.relMsgId);}}
                            data-skin-decoration="correct" title={t('更正关系：{0}；共{1}次更正，单击对比原文与当前正文，双击查看历史', b.relMsgId, correctionCount)}
                            style={{background:isRelWholeSel(b.relMsgId)?"var(--surface-fbbf24)":"var(--surface-rgba-170-110-0-0-9)",
                              color:isRelWholeSel(b.relMsgId)?"var(--ink-111827)":"var(--ink-fff)",borderRadius:3,fontSize:9,padding:"0 4px",fontWeight:600,
                              cursor:"pointer",pointerEvents:"auto",
                              border:isRelWholeSel(b.relMsgId)?"2px solid var(--line-fbbf24)":"1px solid var(--line-rgba-255-255-255-0-15)",
                              boxShadow:isRelWholeSel(b.relMsgId)?"0 1px 4px var(--shadow-rgba-251-191-36-0-35)":"none",
                              whiteSpace:"nowrap",userSelect:"none",flexShrink:0,opacity:correctionBadgeOpacity}}>
                            {correctionBadgeLabel}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}
                <div className="message-card-meta" style={{flexShrink:0,marginLeft:'auto',display:"flex",justifyContent:"flex-end",flexDirection:"column",alignItems:"flex-end"}}>
                  <span className="message-card-identity" style={{display:'inline-flex',alignItems:'center'}}>
                  {msg.readerPreview ? <span className="reader-preview-badge">{t('待发布')}</span> : msg.kind === "join" && onNavigateToMessage ? (
                    <span className="message-card-id"
                      data-rel-overlay="true"
                      onClick={e => { e.stopPropagation(); onNavigateToMessage(msg.id); }}
                      style={{opacity:0.95,fontFamily:"monospace",fontSize:10,color:"var(--ink-93c5fd)",cursor:"pointer",padding:"1px 4px",borderRadius:3,background:"var(--surface-rgba-59-130-246-0-15)",textDecoration:"underline",textUnderlineOffset:2}}
                      title={t('跳转到加入消息 {0} 的当前实际位置', msg.id)}
                    ><bdi dir="ltr">{msg.id}</bdi></span>
                  ) : (
                    <span className="message-card-id" title={msg.id} style={{opacity:0.7}}><bdi dir="ltr">{msg.id}</bdi></span>
                  )}
                  {!msg.readerPreview && <MessageDisplayMarker messageId={msg.id} />}
                  </span>
                  {!msg.readerPreview && <MessageSettlementActions messageId={msg.id} counts={stakeCounts?.[msg.id]}
                    openMessageId={settlementOpenMsgId} openType={settlementOpenType}
                    onTruth={onSettlementToggleTruth} onValue={onSettlementToggleValue} />}
                </div>
              </div>
              </div>
              {msg.state?.suppressed && ['summary', 'merge', 'arrange', 'classify'].includes(msg.relationType ?? '') && (
                <div style={{ fontSize: 11, color: 'var(--ink-fcd34d)' }}>{t('{0} · 原消息已恢复，仍可查看和表态', msg.relationType === 'summary' ? t('覆盖已取消') : t('显示组织已取消'))}</div>
              )}
              {isRejectedRelation(msg,rejectedRelationIds)&&<div style={{fontSize:11,color:'var(--ink-fcd34d)',display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}}>
                <span>{t('显示效果已取消 · 记录与表态保留')}</span>
                {props.onRelatedMessageNavigate&&<button onClick={event=>{event.stopPropagation();props.onRelatedMessageNavigate?.(msg.id);}}>{t('查看有效时的效果')}</button>}
              </div>}
              {joinStatus && (
                <div title={joinPresentation?.hint} style={{ fontSize: 10, fontWeight: 600, color: joinIsInvalid ? 'var(--ink-fca5a5)' : 'var(--ink-86efac)', alignSelf: 'flex-start', padding: '1px 6px', borderRadius: 4, background: joinIsInvalid ? 'var(--surface-rgba-239-68-68-0-16)' : 'var(--surface-rgba-34-197-94-0-15)', border: `1px solid ${joinIsInvalid ? 'var(--line-rgba-239-68-68-0-35)' : 'var(--line-rgba-34-197-94-0-3)'}` }}>
                  {joinPresentation?.label}
                </div>
              )}
              {msg.executedStance && needsSeparateStanceCard(msg, msgMap) && (
                <div style={{ fontSize: 11, color: msg.executedStance.side === 'pro' ? 'var(--ink-86efac)' : 'var(--ink-fca5a5)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                  {msg.executedStance.side === 'pro' ? t('赞同') : t('反对')}{t('：')}{describeUnit({ messageId: msg.executedStance.target.messageId, reference: msg.executedStance.target, selection: { kind: 'whole' } }, msgMap.get(msg.executedStance.target.messageId))}
                </div>
              )}
              {isText&&<div style={{fontSize:11,color:"var(--ink-0b84ff)",marginBottom:4}}>{t('拖选文字即可选择片段，或点击已有高亮片段')}</div>}
              {msg.previewStance && <div><span data-jump-msgids={msg.previewStance.id} className="reader-preview-badge">{msg.previewStance.label}</span></div>}
              <MessageBody message={msg}>{(msg.kind === 'round' || msg.kind === 'round_result') ? (
                <div ref={el=>{contentRefs.current[msg.id]=el;}} style={{fontSize:13,color:"var(--ink-f5f5f5)"}} onMouseUp={e=>onTextMouseUp(e,msg.id)}>
                  <SettlementMessageContent message={msg} onTargetClick={onNavigateToMessage?(_event,id)=>onNavigateToMessage(id):undefined}/>
                </div>
              ) : !msg.joinInfo && !hasMetadataOnlyContent(msg) && (
              <div ref={el=>{contentRefs.current[msg.id]=el;}} style={{fontSize:13,color:"var(--ink-f5f5f5)"}}>
                {msg.parts?.some(part => ['text', 'web', 'code'].includes(part.type))
                  ? msg.parts.filter(part => ['text', 'web', 'code'].includes(part.type)).map(part =>
                    <MessageTextPart key={part.id} message={msg} partId={part.id} activeText={activeTextSelectId === msg.id} onMouseUp={onTextMouseUp}>{renderContent(msg, part.id)}</MessageTextPart>)
                  : <MessageTextPart message={msg} activeText={activeTextSelectId === msg.id} onMouseUp={onTextMouseUp}>{renderContent(msg)}</MessageTextPart>}
              </div>
              )}
              </MessageBody>
              {isContainer && <div className="message-card-members" style={{fontSize:12,color:'var(--ink-9ca3af)',display:'flex',alignItems:'center',gap:12,flexWrap:'wrap'}}>
                <MessageMemberCount total={memberCounts?.total} direct={memberCounts?.direct} showEnterHint={props.containerEntryEnabled!==false&&!traceFrameIds.has(msg.id)&&['classify','summary'].includes(msg.relationType??'')}/>
              </div>}
              <RelatedMessages rows={relatedByTarget.get(msg.id)} selectedUnits={draftUnits} onNavigate={props.onRelatedMessageNavigate??onNavigateToMessage}/>
              {renderRelatedConnections(msg.id)}
              {renderJoinRecords(msg.id, ['classify','summary','merge','arrange'].includes(msg.relationType ?? ''))}
              <DiscussionReplies messageId={msg.id} />
              {shareBadge(msg.id)}
              {(notifyUsersByRelationMsg.get(msg.id)?.length ?? 0) > 0 && (
                <div style={{ marginTop: 6, fontSize: 11, color: 'var(--ink-67e8f9)' }}>{t('通知与会者：')}{notifyUsersByRelationMsg.get(msg.id)!.map((notifyUser, index) => (
                    <React.Fragment key={notifyUser.id}>
                      {index > 0 && t('、')}
                      <span
                        style={{ color: 'var(--ink-a5f3fc)' }}
                        title={t('通知与会者 {0}', notifyUser.username)}
                      >
                        {notifyUser.username}
                      </span>
                    </React.Fragment>
                  ))}
                </div>
              )}
              {/* 加入容器消息：显示容器和目标消息 ID 标签（可点击跳转） */}
              {msg.joinInfo && (() => {
                const { containerId, containerType, targetIds } = msg.joinInfo;
                return (
                  <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 3 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                      <JoinEndpointType messageId={containerId} messages={relatedCatalog} containerType={containerType} containerLabel/>
                      {onNavigateToMessage ? (
                        <span
                            onClick={(e) => { e.stopPropagation(); onNavigateToMessage(containerId); }}
                          style={{ fontSize: 10, fontFamily: "monospace", color: "var(--ink-93c5fd)", cursor: "pointer", padding: "1px 4px", borderRadius: 3, background: "var(--surface-rgba-59-130-246-0-15)", textDecoration: "underline", textUnderlineOffset: 2 }}
                          title={t('跳转到容器消息 {0}', containerId)}
                        >{containerId}</span>
                      ) : (
                        <span style={{ fontSize: 10, fontFamily: "monospace", color: "var(--ink-6b7280-2)", padding: "1px 4px", borderRadius: 3, background: "var(--surface-rgba-107-114-128-0-1)" }}>{containerId}</span>
                      )}
                    </div>
                    {targetIds.length > 0 && (
                      <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                        <span style={{ fontSize: 10, color: "var(--ink-9ca3af)", flexShrink: 0 }}>{t('目标:')}</span>
                        {targetIds.map(tid => <span key={tid} data-join-target={tid} style={{display:'inline-flex',alignItems:'center',gap:4}}>
                          <JoinEndpointType messageId={tid} messages={relatedCatalog}/>
                          {
                          onNavigateToMessage ? (
                            <span
                              key={tid}
                              onClick={(e) => { e.stopPropagation(); onNavigateToMessage(tid); }}
                              style={{ fontSize: 10, fontFamily: "monospace", color: "var(--ink-93c5fd)", cursor: "pointer", padding: "1px 4px", borderRadius: 3, background: "var(--surface-rgba-59-130-246-0-15)", textDecoration: "underline", textUnderlineOffset: 2 }}
                              title={t('跳转到消息 {0}', tid)}
                            >{tid}</span>
                          ) : (
                            <span key={tid} style={{ fontSize: 10, fontFamily: "monospace", color: "var(--ink-6b7280-2)", padding: "1px 4px", borderRadius: 3, background: "var(--surface-rgba-107-114-128-0-1)" }}>{tid}</span>
                          )
                          }
                          {tid===props.joinFilterTargetId&&<span data-join-target-self={tid} style={{fontSize:10,color:'var(--ink-9ca3af)',whiteSpace:'nowrap'}}>{t('（自身）')}</span>}
                          </span>)}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          );
        })()}</div>)}
      </div>
      {SHOW_SELECTED_ACTUAL_RECTS && Object.entries(selectedActualRects).map(([messageId, rect]) => (
        <div
          key={`actual-rect-${messageId}`}
          data-actual-message-rect={messageId}
          title={t('实际矩形：{0}（{1} × {2}）', messageId, Math.round(rect.width), Math.round(rect.height))}
          style={{
            position: 'absolute',
            left: rect.x,
            top: rect.y,
            width: rect.width,
            height: rect.height,
            boxSizing: 'border-box',
            border: '2px solid var(--line-ff3b30)',
            background: 'var(--surface-rgba-255-59-48-0-08)',
            pointerEvents: 'none',
            zIndex: 30,
          }}
        />
      ))}
      {/* Phase 3: Floating settlement panel in graph view */}
      {settlementOpenMsgId && (() => {
        const cardBox = layout[settlementOpenMsgId];
        const gf = groupFrames.find(f => f.relMsgId === settlementOpenMsgId);
        const sf = arrangeFrames.find(f => f.relMsgId === settlementOpenMsgId);
        const box = cardBox || (gf ? { x: gf.rect.x, y: gf.rect.y, width: gf.rect.width, height: gf.rect.height } : null) || (sf ? { x: sf.rect.x, y: sf.rect.y, width: sf.rect.width, height: sf.rect.height } : null);
        if (!box) return null;
        return (
        <div data-settlement-panel style={{
          position: "absolute",
          left: box.x,
          top: box.y + box.height + 8,
          width: 360,
          zIndex: 100,
        }}>
          {settlementOpenType==='REVIEW'?<ReviewPanel messageId={settlementOpenMsgId} revision={msgMap.get(settlementOpenMsgId)?.revision}/>:<><SettlementPanel messageId={settlementOpenMsgId} scopeMessageId={scopeMessageId ?? ''} highlightRoundId={sessionStorage.getItem('settlementHighlightRound')} entryHighlight={settlementEntryHighlight} onMessageCreated={onSettlementMessageCreated} filterSettlementType={settlementOpenType ?? undefined} />
          <RoundHistory messageId={settlementOpenMsgId} compact /></>}
        </div>
        );
      })()}
      {/* SVG layer: frame visuals (behind cards, zIndex:0) so cards float above frames.
          Wide arrange frames (spanning multiple columns) no longer visually encompass
          unrelated cards that happen to share the same horizontal range. */}
      {(arrangeFrames.length>0||groupFrames.length>0)&&(
        <svg width={actualCanvasWidth} height={actualCanvasHeight} style={{position:"absolute",left:0,top:0,zIndex:0,pointerEvents:"none"}}>
          {visibleFrameVisuals.map(visual=>{
            if (visual.type === 'arrange') {
              const sf = visual.frame;
              if (sf.isBlankCorrected) return null;
              const isWhole=isRelWholeSel(sf.relMsgId);
              return (
                <g key={`supp-frame-${sf.relMsgId}`} data-frame-visual={sf.relMsgId} data-frame-depth={frameDepthMap.get(sf.relMsgId) ?? 0} {...skinForMessage(sf.relMsgId)} data-skin-type="arrange" data-whole-selected={isWhole || undefined}><rect data-jump-visual-msgids={sf.relMsgId} x={sf.rect.x} y={sf.rect.y} width={sf.rect.width} height={sf.rect.height}
                  rx={FRAME_RADIUS} ry={FRAME_RADIUS}
                  fill={isWhole?"var(--ink-rgba-251-191-36-0-22)":"var(--ink-rgba-130-80-200-0-04)"}
                  stroke={isWhole?"var(--ink-rgba-251-191-36-1)":"var(--ink-rgba-130-80-200-0-55)"}
                  strokeWidth={isWhole?3:2} strokeDasharray={isWhole?undefined:"5 3"}/>
                <FrameSkin box={sf.rect} /><ViewTargetCorners {...sf.rect}/></g>
              );
            }
            const gf = visual.frame;
            if (gf.isBlankCorrected||collapsedFrameIds.has(gf.relMsgId)) return null;
            const isWhole=isRelWholeSel(gf.relMsgId);
            const isReplaceOverlay = gf.relKind === 'replace-overlay';
            const strokeColor = isWhole
              ? 'var(--ink-rgba-251-191-36-1)'
              : (isReplaceOverlay ? (GROUP_FRAME_STROKE[gf.relColor] ?? 'var(--ink-rgba-180-120-0-0-7)') : (GROUP_FRAME_STROKE[gf.relColor] ?? 'var(--ink-rgba-140-140-150-0-55)'));
            const fillColor = isWhole ? 'var(--ink-rgba-251-191-36-0-22)' : isReplaceOverlay ? 'var(--ink-rgba-200-150-0-0-04)' : 'var(--ink-rgba-130-130-140-0-03)';
            const headerHeight=['classify','summary'].includes(gf.relType)?getGroupHeaderHeight(measuredHeights,gf.relMsgId,hiddenFrameHeaderIds.has(gf.relMsgId)?COMPACT_FRAME_HEADER_HEIGHT:GROUP_HEADER_HEIGHT):0;
            return (
              <g key={`gf-${gf.relMsgId}`} data-frame-visual={gf.relMsgId} data-frame-depth={frameDepthMap.get(gf.relMsgId) ?? 0} {...skinForMessage(gf.relMsgId)} data-skin-type={gf.relType} data-whole-selected={isWhole || undefined}><rect data-jump-visual-msgids={gf.relMsgId} x={gf.rect.x} y={gf.rect.y} width={gf.rect.width} height={gf.rect.height}
                rx={FRAME_RADIUS} ry={FRAME_RADIUS}
                fill={fillColor} stroke={strokeColor}
                strokeWidth={isWhole?3:2} strokeDasharray={isReplaceOverlay?undefined:(isWhole?undefined:"6 3")}/>
              <FrameSkin box={gf.rect} /><ViewTargetCorners {...gf.rect} y={gf.rect.y-headerHeight} height={gf.rect.height+headerHeight}/></g>
            );
          })}
        </svg>
      )}
      {/* Region outlines must follow opaque frame fills to remain visible inside them. */}
      <DiscussionRegions regions={discussionRegions.filter(region=>(!props.visibleMessageIds||props.visibleMessageIds.has(region.targetId))
        &&(!virtual.viewport||intersectsViewport(frameViews.extent(region.targetId,region),virtual.viewport,100)))}
        onToggle={toggleDiscussionBranch} clipFor={frameViews.clipFor} summaryCounts={discussionSummaryCounts}
        onHeaderWidthsChange={measureDiscussionHeaders}
        hiddenSummaryKeys={hiddenDiscussionSummaries} onToggleSummary={toggleDiscussionSummary}/>
      {/* Ordinary cards < paths/arrowheads < labels < selected cards. */}
      {positionedEdges.length>0&&(['paths','labels'] as const).map(layer=>(
        <svg key={layer} data-graph-edge-layer={layer} width={actualCanvasWidth} height={actualCanvasHeight} style={{position:"absolute",left:0,top:0,zIndex:layer==='paths'?GRAPH_EDGE_PATH_LAYER:GRAPH_EDGE_LABEL_LAYER,pointerEvents:"none",overflow:'visible'}}>
          {positionedEdges.map(pe=>{
            const {edge,start,ctrl,end,edgeLabelText,labelX,labelY}=pe;
            // Phase 5: Stance highlight edge coloring
            const isStanceEdge = stanceHighlight && (
              (edge.relationType === 'agree' || edge.relationType === 'disagree') &&
              edge.to.messageId === stanceHighlight.stanceMsgId &&
              stanceHighlight.evidenceMsgIds.includes(edge.from.messageId)
            );
            const isEvidenceEdge = stanceHighlight && (
              edge.relationType === 'reference' &&
              (edge.relationLabel === '证据' || edge.relationLabel === 'evidence') &&
              stanceHighlight.evidenceMsgIds.includes(edge.from.messageId) &&
              stanceHighlight.evidenceMsgIds.includes(edge.to.messageId)
            );
            const color = isEvidenceEdge
              ? 'var(--ink-rgba-245-158-11-0-95)'  // gold for evidence edges
              : isStanceEdge
                ? (edge.relationType === 'agree' ? 'var(--ink-rgba-34-197-94-0-95)' : 'var(--ink-rgba-239-68-68-0-95)')  // brighter green/red for stance edges
                : directedEdgeColor(edge.relationType);
            const edgeStrokeWidth = (isStanceEdge || isEvidenceEdge) ? 2.0 : edge.relationType === 'reply' ? 1.0 : 1.2;
            const relId=edge.relationMessageId,isWhole=isRelWholeSel(relId),isFrag=isEdgeLabelFragSel(relId,edge.id);
            const labelOpacity=isWhole||isFrag?1:edge.relationType==="reply"?0.65:0.9;
            // Blank-corrected: anon-source CORRECT targets a relation message → hide arrow/text, keep bbox for badge
            const isBlankCorrected=anonCorrectedRelMsgIds.has(relId);
            const labelBox = labelBboxes[pe.drawId];
            return (
              <g key={pe.drawId} className="graph-edge-label" {...skinForMessage(edge.relationMessageId)} style={{"--edge-base-width":`${edgeStrokeWidth}px`} as React.CSSProperties} data-relation-type={edge.relationType} data-label-hidden={isBlankCorrected}
                data-edge-emphasis={isEvidenceEdge ? 'evidence' : undefined}
                data-label-selection={isWhole ? 'whole' : isFrag ? 'fragment' : undefined}
                data-jump-visual-msgids={edge.relationMessageId} data-frame-edge-id={edge.id}>
                <DirectedEdgeVisual layer={layer} relationType={edge.relationType} start={start} ctrl={ctrl} end={end} text={edgeLabelText} labelX={labelX} labelY={labelY}
                  labelBox={labelBox} color={color} strokeWidth={edgeStrokeWidth} opacity={labelOpacity} hidden={isBlankCorrected}
                  selection={isWhole?'whole':isFrag?'fragment':undefined}
                  dashed={!!isEvidenceEdge} textRef={element => { textRefs.current[pe.drawId] = element; }} />
              </g>
            );
          })}
        </svg>
      ))}

      {/* Edge label HTML hit areas */}
      {positionedEdges.filter(pe=>!pe.edge.from.messageId.startsWith('anon:')&&getPresentationSpec(pe.edge.relationType).kind==='edge-label'&&!anonCorrectedRelMsgIds.has(pe.edge.relationMessageId)).map(pe=><div key={`start-${pe.drawId}`}
        data-directed-edge-start={pe.edge.relationMessageId} data-directed-edge-source={pe.edge.from.messageId} data-jump-msgids={pe.edge.relationMessageId} data-frame-edge-id={pe.edge.id}
        style={{position:'absolute',left:pe.start.x-8,top:pe.start.y-8,width:16,height:16,pointerEvents:'none'}}/>)}
      {(()=>{
        const corrRendered=new Set<string>();
        const statusRendered=new Set<string>();
        return positionedEdges.map(pe=>{
          const bb=labelBboxes[pe.drawId]; if (!bb) return null;
          const CORR_BADGE_W_EDGE=44;
          const relId=pe.edge.relationMessageId;
          const relation = msgMap.get(relId);
          const previewLabel = relation?.readerPreview ? t('待发布的{0}', getMessageTypeLabel(relation)) : undefined;
          const showStatisticalStatus=!previewLabel&&!statusRendered.has(relId)&&!visibleNormalIds.includes(relId);
          if(showStatisticalStatus)statusRendered.add(relId);
          // A correction badge is shown either when this relation's edge label has been corrected
          // (correctedRelMsgTargets: R1 is corrected) OR when this relation IS the replacement
          // (correctionSrcByNewRelMsg: R2 replaced R1).
          // For corrInfo: only show the badge if NO specific edge fragments were individually corrected
          // (i.e., the correction is whole-relation, not partial/fragment-level).  When specific edges
          // are marked in correctedEdgeIdsByRelMsg, those edges are already hidden from positionedEdges;
          // the remaining edges are uncorrected fragments and must NOT show the correction badge.
          const corrInfo=correctedRelMsgTargets.get(relId);
          const newCorrInfo=correctionSrcByNewRelMsg.get(relId);
          const hasCorrectedFragments=(correctedEdgeIdsByRelMsg.get(relId)?.size??0)>0;
          const showCorrBadge=((!!corrInfo?.length&&!hasCorrectedFragments)||!!newCorrInfo?.length)&&!corrRendered.has(relId);
          if (showCorrBadge) corrRendered.add(relId);
          const padX=8,padY=6;
          const extraLeft=showCorrBadge?CORR_BADGE_W_EDGE+4:0;
          const box:LayoutBox={x:bb.x-padX-extraLeft,y:bb.y-padY,width:bb.width+padX*2+extraLeft+(showStatisticalStatus?EDGE_LABEL_HINT_GAP+EDGE_HINT_W:0),height:bb.height+padY*2};
          const isWhole=isRelWholeSel(relId),isFrag=isEdgeLabelFragSel(relId,pe.edge.id);
          return (
            <div key={`hit-${pe.drawId}`} role="group" tabIndex={previewLabel ? undefined : 0} aria-label={previewLabel ?? t('关系消息 {0}', relId)}
              aria-keyshortcuts={previewLabel ? undefined : 'Enter Space Shift+Enter'} onKeyDown={previewLabel ? undefined : activateMessageFromKeyboard}
              data-msgid={relId} data-jump-msgids={relId} data-directed-edge-label={relId} className="graph-edge-label-hit" data-frame-edge-id={pe.edge.id} data-rel-overlay="true" onClick={e=>onEdgeLabelSingleClick(e,relId,pe.edge.id)} onDoubleClick={e=>onEdgeLabelDoubleClick(e,relId)}
              style={{position:"absolute",left:box.x,top:box.y,width:box.width,height:box.height,zIndex:13,cursor:"pointer",pointerEvents:"auto",background:isWhole||isFrag?"var(--surface-rgba-91-65-0-0-35)":"transparent",borderRadius:6,border:isWhole||isFrag?"1px solid var(--line-rgba-251-191-36-0-95)":"1px solid transparent",boxShadow:isWhole||isFrag?"0 1px 4px var(--shadow-rgba-251-191-36-0-35)":"none"}}
              title={previewLabel ?? `relation=${pe.edge.relationMessageId} edge=${pe.edge.id}`}>
              {showStatisticalStatus&&<div data-edge-label-entry={relId} style={{position:'absolute',left:extraLeft+padX+bb.width+EDGE_LABEL_HINT_GAP,top:'50%',transform:'translateY(-50%)',height:EDGE_HINT_W,display:'flex',alignItems:'center',justifyContent:'center',background:'var(--surface-101010)',borderRadius:3}}>
                <MessageDisplayMarker messageId={relId} />
              </div>}
              {showCorrBadge&&(()=>{
                // Prefer newCorrInfo (this relation IS the replacement) over corrInfo (this relation was corrected)
                const corrRelMsgId = newCorrInfo?.length
                  ? newCorrInfo[0].corrRelMsgId
                  : corrInfo?.length ? corrInfo[0].corrRelMsgId : null;
                if (!corrRelMsgId) return null;
                const isCorrSel=isRelWholeSel(corrRelMsgId);
                return (
                  <div key={`corr-edge-${corrRelMsgId}`} data-msgid={corrRelMsgId} data-jump-msgids={corrRelMsgId} data-rel-overlay="true"
                    onClick={ev=>{ev.stopPropagation();onInlineBadgeClick?.(ev,corrRelMsgId);}}
                    onDoubleClick={ev=>{ev.stopPropagation();onInlineBadgeDoubleClick?.(ev,corrRelMsgId);}}
                    data-skin-decoration="correct" data-skin-selected={isCorrSel} {...skinForMessage(corrRelMsgId)} title={t('更正关系：{0}；单击对比原文与当前正文，双击查看历史', corrRelMsgId)}
                    style={{position:"absolute",left:2,top:"50%",transform:"translateY(-50%)",
                      width:CORR_BADGE_W_EDGE-4,background:isCorrSel?"var(--surface-fbbf24)":"var(--surface-rgba-170-110-0-0-9)",
                      color:isCorrSel?"var(--ink-111827)":"var(--ink-fff)",borderRadius:3,fontSize:9,padding:"0 3px",fontWeight:600,
                      cursor:"pointer",pointerEvents:"auto",
                      border:isCorrSel?"2px solid var(--line-fbbf24)":"1px solid var(--line-rgba-255-255-255-0-15)",
                      boxShadow:isCorrSel?"0 1px 4px var(--shadow-rgba-251-191-36-0-35)":"none",
                      whiteSpace:"nowrap",userSelect:"none",display:"flex",alignItems:"center",
                      justifyContent:"center",boxSizing:"border-box" as const}}>{t('✏更正')}</div>
                );
              })()}
            </div>
          );
        });
      })()}

      {/* Relations drawn only as edge labels share one control for their attached decorations. */}
      {(()=>{
        const rendered=new Set<string>();
        const items: React.ReactNode[]=[];
        for (const pe of positionedEdges) {
          const rt=pe.edge.relationType;
          const relId=pe.edge.relationMessageId;
          const reviews=overlays.edgeReviewBadges?.get(relId);
          if (rt!=="annotation"&&rt!=="reference"&&rt!=="reply"&&!reviews?.length) continue;
          const bb=labelBboxes[pe.drawId]; if (!bb) continue;
          if (rendered.has(relId)) continue;
          const dec=relDecByRelMsgState.get(relId);
          const tagItems=tagsByRelMsgState.get(relId)??[];
          if ((!dec||(dec.agreeCount===0&&dec.disagreeCount===0))&&tagItems.length===0&&!reviews?.length) continue;
          rendered.add(relId);
          const rowLeft=getEdgeDecorationLeft(bb,!visibleNormalIds.includes(relId));
          const decLeft=rowLeft+EDGE_HINT_W+DEC_GAP;
          const voteCount=((dec?.agreeCount??0)>0?1:0)+((dec?.disagreeCount??0)>0?1:0);
          const expanded=visibleDecorationIds.has(relId);
          const stackHeight=voteCount*DEC_H+Math.max(0,voteCount-1)*DEC_GAP;
          let decTop=bb.y+bb.height/2-stackHeight/2;
          if(!decorationToggleRects[relId])items.push(<React.Fragment key={`reldec-toggle-${relId}`}>
            {renderDecorationToggle(relId,{position:'absolute',left:rowLeft,top:bb.y+(bb.height-EDGE_HINT_W)/2,zIndex:15},pe.edge.id)}
          </React.Fragment>);
          for (const kind of ["agree","disagree"] as const) {
            if(!expanded)continue;
            const count=kind==="agree"?dec?.agreeCount??0:dec?.disagreeCount??0;
            if (count<=0) continue;
            const isSelected=isDecorationSelected(relId,kind);
            const bgColor=kind==="agree"?"var(--ink-rgba-2-150-80-0-9)":"var(--ink-rgba-200-40-40-0-9)";
            const icon=<ThemeIcon name={kind} fallback={kind==="agree"?"👍":"👎"} />;
            const label=kind==="agree"?t('赞'):t('反');
            items.push(
              <div key={`reldec-${kind}-${relId}`} {...skinForGroup(kind==='agree'?dec?.agreeRelMsgIds:dec?.disagreeRelMsgIds)} data-skin-decoration={kind} data-skin-selected={isSelected} data-msgid={relId}
                data-jump-msgids={(kind==='agree'?dec?.agreeRelMsgIds:dec?.disagreeRelMsgIds)?.join(' ')} data-rel-overlay="true"
                onClick={ev=>{ev.stopPropagation();}}
                onDoubleClick={ev=>{ev.stopPropagation();onDecorationDoubleClick?.(ev,relId,kind);}}
                title={t('{0}：点击图标快速发送，点击数字区域切换选中，双击进入临时分类', kind==="agree"?t('赞同'):t('反对'))}
                style={{position:"absolute",left:decLeft,top:decTop,width:DEC_W,height:DEC_H,zIndex:14,
                  background:isSelected?"var(--surface-fbbf24)":bgColor,color:isSelected?"var(--ink-111827)":"var(--ink-fff)",borderRadius:4,display:"flex",alignItems:"center",
                  fontSize:11,pointerEvents:"auto",boxShadow:isSelected?"0 2px 6px var(--shadow-rgba-0-0-0-0-5)":"0 2px 6px var(--shadow-rgba-0-0-0-0-5)",border:isSelected?"2px solid var(--line-fbbf24)":"1px solid var(--line-rgba-255-255-255-0-08)",
                  overflow:"hidden"}}>
                <div onClick={ev=>{ev.stopPropagation();onDecorationIconClick?.(relId,kind);}}
                  style={{width:DEC_ICON_W,height:"100%",display:"flex",alignItems:"center",justifyContent:"center",
                    cursor:"pointer",flexShrink:0,background:"var(--surface-rgba-0-0-0-0-15)",fontSize:12}}
                  title={t('点击：快速发送{0}', kind==="agree"?t('赞同'):t('反对'))}>{icon}</div>
                <div onClick={ev=>{ev.stopPropagation();onDecorationBodyClick?.(ev,relId,kind);}}
                  style={{flex:1,height:"100%",display:"flex",alignItems:"center",justifyContent:"center",gap:2,cursor:"pointer"}}>
                  <span style={{fontWeight:700}}>{count}</span>
                  <span style={{fontSize:9,opacity:0.85}}>{label}</span>
                </div>
              </div>
            );
            decTop+=DEC_H+DEC_GAP;
          }
          const voteWidth=voteCount>0?getDecorationColumnWidth(expanded):0;
          const reviewWidth=expanded?Math.max(0,...(reviews??[]).map(badge=>badge.width)):0;
          const annotation=getAnnotationPlacement({x:rowLeft-DEC_RIGHT_GAP,y:bb.y,width:0,height:bb.height},voteWidth,reviewWidth);
          decTop=annotation.y;
          // TAG badges on this relation message — aggregated by label text
          const tagGroupMap=new Map<string,{label:string;relMsgIds:string[]}>();
          for (const {label:itemLabel,relMsgId:tagRelMsgId} of tagItems) {
            const existing=tagGroupMap.get(itemLabel);
            if (existing) { existing.relMsgIds.push(tagRelMsgId); }
            else { tagGroupMap.set(itemLabel,{label:itemLabel,relMsgIds:[tagRelMsgId]}); }
          }
          for (const {label:tagLabel,relMsgIds} of tagGroupMap.values()) {
            if(!visibleDecorationIds.has(relId))continue;
            const count=relMsgIds.length;
            const displayLabel=count>1?t('{0}（{1}人）', tagLabel, count):tagLabel;
            const tagW=Math.max(TAG_MIN_W,displayLabel.length*8+8+28);
            items.push(
              <div key={`reltag-${relMsgIds[0]}`} data-msgid={relId} data-jump-msgids={[relId, ...relMsgIds].join(' ')} data-rel-overlay="true"
                onClick={ev=>{ev.stopPropagation();onTagBodyClick?.(ev,relId,tagLabel,relMsgIds);}}
                onDoubleClick={ev=>{ev.stopPropagation();onTagDoubleClick?.(ev,relId,tagLabel,relMsgIds);}}
                data-skin-tag="true" data-skin-selected={relMsgIds.some(isRelWholeSel)} {...skinForGroup(relMsgIds)} title={t('标注：{0}；单击选中，双击进入临时分类', displayLabel)}
                style={{position:"absolute",left:annotation.x-TAG_HIT_PAD_X,top:decTop-TAG_HIT_PAD,
                  width:tagW+2*TAG_HIT_PAD_X,height:TAG_H+2*TAG_HIT_PAD,
                  zIndex:14,cursor:"pointer",pointerEvents:"auto",background:"transparent",
                  display:"flex",alignItems:"center",justifyContent:"center",
                  padding:`${TAG_HIT_PAD}px ${TAG_HIT_PAD_X}px`,boxSizing:"border-box"}}>
                <span style={{display:"inline-flex",alignItems:"center",justifyContent:"center",
                  width:tagW,height:TAG_H,boxSizing:"border-box",
                  background:"var(--surface-rgba-180-150-0-0-85)",color:"var(--ink-fff)",borderRadius:3,
                  fontSize:10,padding:"0 4px",boxShadow:"0 1px 4px var(--shadow-rgba-0-0-0-0-4)",
                  border:"1px solid var(--line-rgba-255-255-255-0-15)",
                  whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>
                  🏷{displayLabel}
                </span>
              </div>
            );
            if(hasNestedReviews(relMsgIds)){
              const toggleLeft=annotation.x+tagW+DEC_RIGHT_GAP;
              items.push(<React.Fragment key={`rel-tag-review-${relMsgIds[0]}`}>
                {renderDecorationToggle(relMsgIds,{position:'absolute',left:toggleLeft,top:decTop+(TAG_H-EDGE_HINT_W)/2,zIndex:15},pe.edge.id)}
                {renderNestedReviews(relMsgIds,relId,toggleLeft+EDGE_HINT_W+DEC_GAP,decTop,pe.edge.id)}
              </React.Fragment>);
            }
            const rows=Math.max(1,...relMsgIds.map(id=>visibleDecorationIds.has(id)?overlays.edgeReviewBadges.get(id)?.length??0:0));
            decTop+=rows*(TAG_H+TAG_V_GAP);
          }
          decTop=annotation.y;
          if(expanded)for(const badge of reviews??[]){
            const style:React.CSSProperties={position:'absolute',left:annotation.reviewX,top:decTop,width:badge.width,height:TAG_H,zIndex:14};
            items.push(badge.group
              ? <ReviewVoteBadge key={`${relId}-${badge.group.verdict}`} data-jump-visual-msgids={relId} data-frame-edge-id={pe.edge.id} group={badge.group} onOpen={props.onOpenReviewVotes} style={style}
                  pending={badge.group.votes.some(vote=>props.pendingMessageIds?.includes(vote.id))}/>
              : <ReviewVoteLoadStatus key={`load-reviews-${relId}`} targetId={relId} label={badge.label}
                  data-jump-visual-msgids={relId} data-frame-edge-id={pe.edge.id} style={{...style,fontSize:11,padding:0}} onLoad={props.onExpandDecorations}/>);
            decTop+=TAG_H+TAG_V_GAP;
          }
        }
        return items;
      })()}


      {/* arrange frame border-strip hit areas — 4 thin divs at zIndex:4 covering the frame border,
          one strip per side. Each strip stays inside the frame's padding so it does not
          intercept the controls of a surrounding discussion region.
          arrange relation messages are treated as first-class messages: single-click toggles whole
          selection (like a normal message card), double-click uses the message double-click handler.
          When isBlankCorrected, the frame border is invisible so border strips are omitted; only the
          correction badge is rendered so users can interact with the correction. */}
      {visibleArrangeFrames.map(sf=>{
        const handleClick=(e: React.MouseEvent)=>{e.stopPropagation();onMessageClick(e,sf.relMsgId);};
        const handleDblClick=(e: React.MouseEvent)=>{e.stopPropagation();onMessageDoubleClick(e,sf.relMsgId);};
        const {x,y,width,height}=sf.rect;
        const HH=FRAME_PAD;
        // Nested frames need higher zIndex so clicks hit inner frame before outer
        const frameZ = 4 + (frameDepthMap.get(sf.relMsgId) ?? 0);
        const stripBase: React.CSSProperties={position:"absolute",zIndex:frameZ,cursor:"pointer",pointerEvents:"auto",background:"transparent"};
        const title=t('排列关系：{0}；单击选中，双击展开详情', sf.relMsgId);
        const sfCorrInfo=correctedRelMsgTargets.get(sf.relMsgId);
        const cardHeaderRect = getMergeCardHeaderRect(sf.rect, measuredWidths[sf.relMsgId]);
        return (
          <React.Fragment key={`supp-hit-${sf.relMsgId}`}>
            {/* Border strips — omitted when blank-corrected (no visible frame border) */}
            {!sf.isBlankCorrected&&<>
              {/* Top strip — full width including corners */}
              <div data-msgid={sf.relMsgId} data-rel-overlay="true" onClick={handleClick} onDoubleClick={handleDblClick} title={title}
                style={{...stripBase,left:x,top:y,width,height:HH}}/>
              {/* Bottom strip — full width including corners */}
              <div data-msgid={sf.relMsgId} data-rel-overlay="true" onClick={handleClick} onDoubleClick={handleDblClick} title={title}
                style={{...stripBase,left:x,top:y+height-HH,width,height:HH}}/>
              {/* Left strip — between top and bottom strips */}
              <div data-msgid={sf.relMsgId} data-rel-overlay="true" onClick={handleClick} onDoubleClick={handleDblClick} title={title}
                style={{...stripBase,left:x,top:y+HH,width:HH,height:height-HH*2}}/>
              {/* Right strip — between top and bottom strips */}
              <div data-msgid={sf.relMsgId} data-rel-overlay="true" onClick={handleClick} onDoubleClick={handleDblClick} title={title}
                style={{...stripBase,left:x+width-HH,top:y+HH,width:HH,height:height-HH*2}}/>
            </>}
            {!sf.isBlankCorrected && <button type="button" data-arrange-card-toggle={sf.relMsgId}
              aria-label={t('{0}排列消息卡 {1}', cardFrameIds.has(sf.relMsgId) ? t('收起') : t('显示'), sf.relMsgId)}
              aria-expanded={cardFrameIds.has(sf.relMsgId)} title={t('{0}排列消息卡', cardFrameIds.has(sf.relMsgId) ? t('收起') : t('显示'))}
              onMouseDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
              onClick={event => { event.stopPropagation(); setExpandedFrameIds(previous => previous.includes(sf.relMsgId)
                ? previous.filter(id => id !== sf.relMsgId) : [...previous, sf.relMsgId]); }}
              style={{position:'absolute',left:x+(sfCorrInfo?100:8),top:y-EDGE_HINT_W,zIndex:frameZ+2,
                width:EDGE_HINT_W,height:EDGE_HINT_W,padding:0,border:'1px solid var(--line-rgba-167-139-250-0-4)',borderRadius:4,
                background:'var(--surface-171324)',color:'var(--ink-c4b5fd)',fontSize:10,cursor:'pointer',pointerEvents:'auto'}}>
              {cardFrameIds.has(sf.relMsgId) ? '▾' : '▸'}
            </button>}
            {cardFrameIds.has(sf.relMsgId) && virtual.mounted.has(sf.relMsgId) && <div data-msgid={sf.relMsgId} data-rel-overlay="true" data-frame-header="true" data-structural-card="true" data-frame-depth={frameDepthMap.get(sf.relMsgId) ?? 0} data-skin-frame-header="true" {...skinForMessage(sf.relMsgId)} data-skin-type="arrange" data-skin-selected={isRelWholeSel(sf.relMsgId)}
              data-measure-min-height={MERGE_CARD_H} ref={el => { cardRefs.current[sf.relMsgId] = el; }}
              role="group" tabIndex={0} aria-label={t('组织消息 {0}', sf.relMsgId)} aria-keyshortcuts="Enter Space Shift+Enter"
              onKeyDown={activateMessageFromKeyboard} onClick={handleClick} onDoubleClick={handleDblClick} title={title}
              style={{ position: 'absolute', left: cardHeaderRect.x, top: cardHeaderRect.y, width: cardHeaderRect.width, minHeight: cardHeaderRect.height,
                zIndex: isRelWholeSel(sf.relMsgId)||activeTextSelectId===sf.relMsgId ? Math.max(GRAPH_SELECTED_CARD_LAYER, frameZ + 1) : frameZ + 1, cursor: 'pointer', pointerEvents: 'auto', userSelect: 'none', boxSizing: 'border-box',
                color: 'var(--ink-f5f5f5)', borderRadius: 6, padding: '4px 10px',
                background: isRelWholeSel(sf.relMsgId) ? 'var(--surface-rgba-91-65-0-0-55)' : 'var(--surface-1f1f1f)',
                border: isRelWholeSel(sf.relMsgId) ? '2px solid var(--line-fbbf24)' : lastClickedMessageId === sf.relMsgId ? '1px solid var(--line-rgba-56-189-248-0-8)' : '1px solid var(--line-444)',
                outline: lastClickedMessageId === sf.relMsgId ? '1px dashed var(--line-0b84ff)' : 'none',
                boxShadow: '0 6px 14px var(--shadow-rgba-0-0-0-0-35)' }}>
              <OrganizationFrameHeader message={msgMap.get(sf.relMsgId)} messageId={sf.relMsgId} kind="arrange" depth={frameDepthMap.get(sf.relMsgId) ?? 0}
                homeLabel={homeRoleLabel(sf.relMsgId)} homeReason={props.homeReasonByMessageId?.get(sf.relMsgId)}
                correctionRecords={renderCorrectionRecords(sf.relMsgId)}
                joinBadges={renderJoinRecords(sf.relMsgId,true,true)}
                memberCount={props.getMemberCounts?.(sf.relMsgId).total} directMemberCount={props.getMemberCounts?.(sf.relMsgId).direct}
                selectedUnits={draftUnits} activeText={activeTextSelectId === sf.relMsgId} onTextMouseUp={onTextMouseUp}
                counts={stakeCounts?.[sf.relMsgId]} openMessageId={settlementOpenMsgId} openType={settlementOpenType}
                onTruth={onSettlementToggleTruth} onValue={onSettlementToggleValue} />
              {renderRelatedConnections(sf.relMsgId)}
            </div>}
            {/* Correction badge — embedded in frame top border when this arrange is a CORRECT target */}
            {sfCorrInfo&&(()=>{
              const ci=sfCorrInfo[0];
              const isCorrSel=isRelWholeSel(ci.corrRelMsgId);
              return (
                <div key={`corr-supp-${ci.corrRelMsgId}`} data-jump-visual-msgids={`${sf.relMsgId} ${ci.corrRelMsgId}`} data-rel-overlay="true"
                  onClick={ev=>{ev.stopPropagation();onInlineBadgeClick?.(ev,ci.corrRelMsgId);}}
                  onDoubleClick={ev=>{ev.stopPropagation();onInlineBadgeDoubleClick?.(ev,ci.corrRelMsgId);}}
                  data-skin-decoration="correct" data-skin-selected={isCorrSel} {...skinForMessage(ci.corrRelMsgId)} title={t('更正关系：{0}；单击对比原文与当前正文，双击查看历史', ci.corrRelMsgId)}
                  style={{position:"absolute",left:x+4,top:y-HH+1,zIndex:5,
                    background:isCorrSel?"var(--surface-fbbf24)":"var(--surface-rgba-170-110-0-0-9)",
                    color:isCorrSel?"var(--ink-111827)":"var(--ink-fff)",borderRadius:3,fontSize:9,padding:"0 4px",fontWeight:600,
                    cursor:"pointer",pointerEvents:"auto",
                    border:isCorrSel?"2px solid var(--line-fbbf24)":"1px solid var(--line-rgba-255-255-255-0-15)",
                    boxShadow:isCorrSel?"0 1px 4px var(--shadow-rgba-251-191-36-0-35)":"none",
                    whiteSpace:"nowrap",userSelect:"none",
                    height:HH*2-2,display:"flex",alignItems:"center"}}>{t('✏更正')}</div>
              );
            })()}
          </React.Fragment>
        );
      })}

      {/* GROUP frame hit strips (CLASSIFY/MERGE/CORRECT/SUMMARY) */}
      {visibleGroupFrames.map(gf=>{
        const handleClick=(e: React.MouseEvent)=>{e.stopPropagation();(onGroupFrameClick??onMessageClick)(e,gf.relMsgId);};
        const handleDblClick=(e: React.MouseEvent)=>{e.stopPropagation();(onGroupFrameDoubleClick??onMessageDoubleClick)(e,gf.relMsgId);};
        const {x,y,width,height}=gf.rect;
        const HH=FRAME_PAD;
        const groupHeaderRect = getGroupHeaderRect(gf.rect, getGroupHeaderHeight(measuredHeights, gf.relMsgId,hiddenFrameHeaderIds.has(gf.relMsgId)?COMPACT_FRAME_HEADER_HEIGHT:GROUP_HEADER_HEIGHT));
        const gfZ = 4 + (frameDepthMap.get(gf.relMsgId) ?? 0);
        const isSummaryHeader = gf.relType === "summary";
        const headerHidden = hiddenFrameHeaderIds.has(gf.relMsgId)&&(gf.relType==='classify'||gf.relType==='summary');
        const canEnterHeader=props.containerEntryEnabled!==false&&!!props.onFrameHeaderDoubleClick&&(gf.relType==='classify'||gf.relType==='summary');
        const frameMessage=msgMap.get(gf.relMsgId);
        const headerKindColor = isSummaryHeader ? "var(--ink-34d399)" : "var(--ink-a78bfa)";
        const stripBase: React.CSSProperties={position:"absolute",zIndex:gfZ,cursor:"pointer",pointerEvents:"auto",background:"transparent"};
        const title=(gf.relType === "classify" || gf.relType === "summary")
          ? t('{0}：{1}；单击选中，双击展开或收起框架', gf.relType === "summary" ? t('总结') : t('分类'), gf.relMsgId)
          : t('{0}关系：{1}；单击选中，双击展开详情', gf.relLabel, gf.relMsgId);
        const gfCorrInfo=correctedRelMsgTargets.get(gf.relMsgId);
        return (
          <React.Fragment key={`gf-hit-${gf.relMsgId}`}>
            {/* Border strips — omitted when blank-corrected (no visible frame border) */}
            {!gf.isBlankCorrected&&!collapsedFrameIds.has(gf.relMsgId)&&<>
              <div data-msgid={gf.relMsgId} data-rel-overlay="true" onClick={handleClick} onDoubleClick={handleDblClick} title={title}
                style={{...stripBase,left:x,top:y,width,height:HH}}/>
              <div data-msgid={gf.relMsgId} data-rel-overlay="true" onClick={handleClick} onDoubleClick={handleDblClick} title={title}
                style={{...stripBase,left:x,top:y+height-HH,width,height:HH}}/>
              <div data-msgid={gf.relMsgId} data-rel-overlay="true" onClick={handleClick} onDoubleClick={handleDblClick} title={title}
                style={{...stripBase,left:x,top:y+HH,width:HH,height:height-HH*2}}/>
              <div data-msgid={gf.relMsgId} data-rel-overlay="true" onClick={handleClick} onDoubleClick={handleDblClick} title={title}
                style={{...stripBase,left:x+width-HH,top:y+HH,width:HH,height:height-HH*2}}/>
            </>}
            {/* Correction badge — embedded in frame top border when this group frame is a CORRECT target */}
            {gfCorrInfo&&(()=>{
              const ci=gfCorrInfo[0];
              const isCorrSel=isRelWholeSel(ci.corrRelMsgId);
              return (
                <div key={`corr-gf-${ci.corrRelMsgId}`} data-jump-visual-msgids={`${gf.relMsgId} ${ci.corrRelMsgId}`} data-rel-overlay="true"
                  onClick={ev=>{ev.stopPropagation();onInlineBadgeClick?.(ev,ci.corrRelMsgId);}}
                  onDoubleClick={ev=>{ev.stopPropagation();onInlineBadgeDoubleClick?.(ev,ci.corrRelMsgId);}}
                  data-skin-decoration="correct" data-skin-selected={isCorrSel} {...skinForMessage(ci.corrRelMsgId)} title={t('更正关系：{0}；单击对比原文与当前正文，双击查看历史', ci.corrRelMsgId)}
                  style={{position:"absolute",left:x+4,top:y-HH+1,zIndex:5,
                    background:isCorrSel?"var(--surface-fbbf24)":"var(--surface-rgba-170-110-0-0-9)",
                    color:isCorrSel?"var(--ink-111827)":"var(--ink-fff)",borderRadius:3,fontSize:9,padding:"0 4px",fontWeight:600,
                    cursor:"pointer",pointerEvents:"auto",
                    border:isCorrSel?"2px solid var(--line-fbbf24)":"1px solid var(--line-rgba-255-255-255-0-15)",
                    boxShadow:isCorrSel?"0 1px 4px var(--shadow-rgba-251-191-36-0-35)":"none",
                    whiteSpace:"nowrap",userSelect:"none",
                    height:HH*2-2,display:"flex",alignItems:"center"}}>{t('✏更正')}</div>
              );
            })()}
            {virtual.mounted.has(gf.relMsgId) && (gf.relType === "classify" || gf.relType === "summary" || gf.relType === "merge") && (
              <div key={headerHidden?'controls':'card'} data-msgid={gf.relMsgId} data-rel-overlay="true" data-frame-header="true" data-structural-card={gf.relType==='merge'||undefined} data-frame-card-hidden={headerHidden||undefined} data-frame-depth={frameDepthMap.get(gf.relMsgId) ?? 0} data-skin-frame-header={headerHidden?undefined:'true'} {...(headerHidden?{}:skinForMessage(gf.relMsgId))} data-skin-type={headerHidden?undefined:gf.relType} data-skin-selected={isRelWholeSel(gf.relMsgId)}
                data-measure-min-height={headerHidden?COMPACT_FRAME_HEADER_HEIGHT:gf.relType === 'merge' ? MERGE_CARD_H : GROUP_HEADER_HEIGHT}
                ref={el => { cardRefs.current[gf.relMsgId] = el; }}
                role="group" tabIndex={0} aria-label={`${headerHidden?t('框架控制'):t('组织消息')} ${gf.relMsgId}`} aria-keyshortcuts="Enter Space Shift+Enter" onKeyDown={activateMessageFromKeyboard}
                onClick={handleClick}
                onDoubleClick={e=>props.onFrameHeaderDoubleClick?props.onFrameHeaderDoubleClick(e,gf.relMsgId):handleDblClick(e)}
                title={gf.relType==='classify'||gf.relType==='summary'?t('{0}：{1}；单击选中{2}', gf.relType==='summary'?t('总结'):t('分类'), gf.relMsgId, canEnterHeader&&!headerHidden?t('，双击进入临时分类'):''):title}
                style={{
                  ...(gf.relType === "merge"
                    ? (() => {
                        const mergeCardHeaderRect = getMergeCardHeaderRect(gf.rect, measuredWidths[gf.relMsgId]);
                        return {
                          left: mergeCardHeaderRect.x,
                          top: mergeCardHeaderRect.y,
                          width: mergeCardHeaderRect.width,
                          minHeight: mergeCardHeaderRect.height,
                          color: "var(--ink-f5f5f5)",
                          borderRadius: 6,
                          background: isRelWholeSel(gf.relMsgId) ? "var(--surface-rgba-91-65-0-0-55)" : "var(--surface-1f1f1f)",
                          border: isRelWholeSel(gf.relMsgId) ? "2px solid var(--line-fbbf24)" : (lastClickedMessageId===gf.relMsgId ? "1px solid var(--line-rgba-56-189-248-0-8)" : "1px solid var(--line-444)"),
                          boxShadow: isRelWholeSel(gf.relMsgId) ? "0 8px 20px var(--shadow-rgba-251-191-36-0-28)" : (lastClickedMessageId===gf.relMsgId ? "0 6px 16px var(--shadow-rgba-56-189-248-0-14)" : "0 6px 14px var(--shadow-rgba-0-0-0-0-35)"),
                          outline: lastClickedMessageId===gf.relMsgId ? "1px dashed var(--line-0b84ff)" : "none",
                          padding: "4px 10px",
                        } as React.CSSProperties;
                      })()
                    : {
                        left: groupHeaderRect.x,
                        top: groupHeaderRect.y,
                        width: groupHeaderRect.width,
                        minHeight: GROUP_HEADER_HEIGHT,
                        background: isRelWholeSel(gf.relMsgId) ? "var(--surface-5b4100)" : isSummaryHeader ? "var(--surface-rgba-52-211-153-0-08)" : "var(--surface-1f1f1f)",
                        color: "var(--ink-f5f5f5)",
                        borderRadius: 6,
                        borderTop: isRelWholeSel(gf.relMsgId) ? "2px solid var(--line-fbbf24)" : lastClickedMessageId===gf.relMsgId ? "1px solid var(--line-rgba-56-189-248-0-8)" : "1px solid var(--line-444)",
                        borderRight: isRelWholeSel(gf.relMsgId) ? "2px solid var(--line-fbbf24)" : lastClickedMessageId===gf.relMsgId ? "1px solid var(--line-rgba-56-189-248-0-8)" : "1px solid var(--line-444)",
                        borderBottom: isRelWholeSel(gf.relMsgId) ? "2px solid var(--line-fbbf24)" : lastClickedMessageId===gf.relMsgId ? "1px solid var(--line-rgba-56-189-248-0-8)" : "1px solid var(--line-444)",
                        borderLeft: isRelWholeSel(gf.relMsgId) ? "2px solid var(--line-fbbf24)" : lastClickedMessageId===gf.relMsgId ? "1px solid var(--line-rgba-56-189-248-0-8)" : `3px solid ${headerKindColor}`,
                        boxShadow: isRelWholeSel(gf.relMsgId) ? "0 8px 20px var(--shadow-rgba-251-191-36-0-28)" : (lastClickedMessageId===gf.relMsgId ? "0 6px 16px var(--shadow-rgba-56-189-248-0-14)" : "0 4px 10px var(--shadow-rgba-0-0-0-0-5)"),
                        outline: lastClickedMessageId===gf.relMsgId ? "1px dashed var(--line-0b84ff)" : "none",
                        padding: "12px 16px",
                        display: "flex",
                        flexDirection: "column",
                        gap: 8,
                      }),
                  position: "absolute",
                  zIndex: isRelWholeSel(gf.relMsgId)||activeTextSelectId===gf.relMsgId ? GRAPH_SELECTED_CARD_LAYER : 5,
                  cursor: "pointer",
                  pointerEvents: "auto",
                  userSelect: "none",
                  boxSizing: "border-box",
                  ...(headerHidden?{minHeight:COMPACT_FRAME_HEADER_HEIGHT,background:'transparent',border:0,boxShadow:'none',outline:'none',padding:0,gap:0}:{}),
                }}>
                {!headerHidden&&<OrganizationFrameHeader message={msgMap.get(gf.relMsgId)} messageId={gf.relMsgId} kind={gf.relType} depth={frameDepthMap.get(gf.relMsgId) ?? 0} joinBadges={renderJoinRecords(gf.relMsgId,true,true)}
                  canEnter={canEnterHeader}
                  homeLabel={homeRoleLabel(gf.relMsgId)} homeReason={props.homeReasonByMessageId?.get(gf.relMsgId)}
                  correctionRecords={renderCorrectionRecords(gf.relMsgId)}
                  memberCount={props.getMemberCounts?.(gf.relMsgId).total} directMemberCount={props.getMemberCounts?.(gf.relMsgId).direct}
                  selectedUnits={draftUnits} activeText={activeTextSelectId === gf.relMsgId} onTextMouseUp={onTextMouseUp}
                  counts={stakeCounts?.[gf.relMsgId]} openMessageId={settlementOpenMsgId} openType={settlementOpenType}
                  onTruth={onSettlementToggleTruth} onValue={onSettlementToggleValue} />}
                {(gf.relType==='classify'||gf.relType==='summary')&&<FrameViewportTools id={gf.relMsgId} size={frameViewSizes[gf.relMsgId]}
                  compactTitle={headerHidden?`${gf.relType==='summary'?t('总结'):t('分类')} · ${frameMessage?(gf.relType==='summary'&&frameMessage.content||getOrganizationTitle(frameMessage)):gf.relMsgId}`:undefined}
                  collapsed={collapsedFrameIds.has(gf.relMsgId)} onToggleCollapsed={()=>toggleFrameVisibility(gf.relMsgId)}
                  headerHidden={headerHidden} onToggleHeader={()=>toggleFrameVisibility(gf.relMsgId,true)}
                  full={naturalScene.fullFrameIds.includes(gf.relMsgId)} onToggleFull={()=>setFrameFullOverrides(previous=>({...previous,[gf.relMsgId]:!naturalScene.fullFrameIds.includes(gf.relMsgId)}))}
                  natural={gf.rect} onChange={size=>resizeFrame(gf.relMsgId,size)}/>}
                {!headerHidden&&renderRelatedConnections(gf.relMsgId)}
              </div>
            )}
          </React.Fragment>
        );
      })}

      {/* arrange frame decoration badges — full-size AGREE/DISAGREE badges to the RIGHT of the frame,
          styled and interactive identically to text-message decoration badges.
          Icon area: quick-send agree/disagree targeting the arrange relation message.
          Body area: toggle selection of all agree/disagree relation messages on this arrange. */}
      {visibleArrangeFrames.map(sf=>{
        const anchor=frameDecorationAnchors[sf.relMsgId]??sf.rect;
        const sfDecLeft=anchor.x+anchor.width+DEC_RIGHT_GAP;
        let sfDecTop=anchor.y+DEC_RIGHT_TOP;
        const nodes: React.ReactNode[]=[];
        // Shown cards keep an arbitration entry even when offscreen.
        if (onSettlementToggleTruth && cardFrameIds.has(sf.relMsgId) && !virtual.mounted.has(sf.relMsgId)) {
          nodes.push(
            <div key={`sf-settle-${sf.relMsgId}`} data-jump-visual-msgids={sf.relMsgId} data-rel-overlay="true"
              style={{position:"absolute",left:sfDecLeft,top:sfDecTop,zIndex:7,
                display:"flex",gap:4,alignItems:"center",pointerEvents:"auto"}}>
              <MessageSettlementActions messageId={sf.relMsgId} counts={stakeCounts?.[sf.relMsgId]}
                openMessageId={settlementOpenMsgId} openType={settlementOpenType}
                onTruth={onSettlementToggleTruth} onValue={onSettlementToggleValue} />
            </div>
          );
          sfDecTop += DEC_H + DEC_GAP;
        }
        if(sf.relAgreeCount>0||sf.relDisagreeCount>0||decorationToggleRects[sf.relMsgId]){
          nodes.push(<React.Fragment key={`sf-vote-toggle-${sf.relMsgId}`}>
            {renderDecorationToggle(sf.relMsgId,{position:'absolute',left:sfDecLeft,top:sfDecTop,zIndex:8})}
          </React.Fragment>);
        }
        for (const kind of ["agree","disagree"] as const) {
          if (!visibleDecorationIds.has(sf.relMsgId)) continue;
          const count=kind==="agree"?sf.relAgreeCount:sf.relDisagreeCount;
          if (count<=0) continue;
          const isSelected=isDecorationSelected(sf.relMsgId,kind);
          const bgColor=kind==="agree"?"var(--ink-rgba-2-150-80-0-9)":"var(--ink-rgba-200-40-40-0-9)";
          const icon=<ThemeIcon name={kind} fallback={kind==="agree"?"👍":"👎"} />;
          const label=kind==="agree"?t('赞'):t('反');
          nodes.push(
            <div key={`sf-${kind}-${sf.relMsgId}`} {...skinForGroup(kind==='agree'?sf.relAgreeMsgIds:sf.relDisagreeMsgIds)} data-skin-decoration={kind} data-skin-selected={isSelected} data-msgid={sf.relMsgId}
              data-jump-msgids={(kind === 'agree' ? sf.relAgreeMsgIds : sf.relDisagreeMsgIds).join(' ')} data-rel-overlay="true"
              onClick={ev=>{ev.stopPropagation();}}
              onDoubleClick={ev=>{ev.stopPropagation();onDecorationDoubleClick?.(ev,sf.relMsgId,kind);}}
              title={t('{0}：点击图标快速发送，点击数字区域切换选中，双击进入临时分类', kind==="agree"?t('赞同'):t('反对'))}
              style={{position:"absolute",left:sfDecLeft+EDGE_HINT_W+DEC_GAP,top:sfDecTop,width:DEC_W,height:DEC_H,zIndex:7,
                background:isSelected?"var(--surface-fbbf24)":bgColor,color:isSelected?"var(--ink-111827)":"var(--ink-fff)",borderRadius:4,display:"flex",alignItems:"center",
                fontSize:11,pointerEvents:"auto",boxShadow:isSelected?"0 2px 6px var(--shadow-rgba-0-0-0-0-5)":"0 2px 6px var(--shadow-rgba-0-0-0-0-5)",border:isSelected?"2px solid var(--line-fbbf24)":"1px solid var(--line-rgba-255-255-255-0-08)",
                overflow:"hidden"}}>
              <div onClick={ev=>{ev.stopPropagation();onDecorationIconClick?.(sf.relMsgId,kind);}}
                style={{width:DEC_ICON_W,height:"100%",display:"flex",alignItems:"center",justifyContent:"center",
                  cursor:"pointer",flexShrink:0,background:"var(--surface-rgba-0-0-0-0-15)",fontSize:12}}
                title={t('点击：快速发送{0}', kind==="agree"?t('赞同'):t('反对'))}>{icon}</div>
              <div onClick={ev=>{ev.stopPropagation();onDecorationBodyClick?.(ev,sf.relMsgId,kind);}}
                style={{flex:1,height:"100%",display:"flex",alignItems:"center",justifyContent:"center",gap:2,cursor:"pointer"}}>
                <span style={{fontWeight:700}}>{count}</span>
                <span style={{fontSize:9,opacity:0.85}}>{label}</span>
              </div>
            </div>
          );
          sfDecTop+=DEC_H+DEC_GAP;
        }
        return <React.Fragment key={`supp-dec-${sf.relMsgId}`}>{nodes}</React.Fragment>;
      })}

      {/* GROUP frame decoration badges — AGREE/DISAGREE badges to the RIGHT of the group frame */}
      {visibleGroupFrames.map(gf=>{
        if (gf.relAgreeCount===0&&gf.relDisagreeCount===0&&!decorationToggleRects[gf.relMsgId]) return null;
        const anchor=frameDecorationAnchors[gf.relMsgId]??gf.rect;
        const gfDecLeft=anchor.x+anchor.width+DEC_RIGHT_GAP;
        let gfDecTop=anchor.y+DEC_RIGHT_TOP;
        const nodes: React.ReactNode[]=[renderDecorationToggle(gf.relMsgId,{position:'absolute',left:gfDecLeft,top:gfDecTop,zIndex:8})];
        for (const kind of ["agree","disagree"] as const) {
          if(!visibleDecorationIds.has(gf.relMsgId))continue;
          const count=kind==="agree"?gf.relAgreeCount:gf.relDisagreeCount;
          if (count<=0) continue;
          const isSelected=isDecorationSelected(gf.relMsgId,kind);
          const bgColor=kind==="agree"?"var(--ink-rgba-2-150-80-0-9)":"var(--ink-rgba-200-40-40-0-9)";
          const icon=<ThemeIcon name={kind} fallback={kind==="agree"?"👍":"👎"} />;
          const label=kind==="agree"?t('赞'):t('反');
          nodes.push(
            <div key={`gf-${kind}-${gf.relMsgId}`} {...skinForGroup(kind==='agree'?gf.relAgreeMsgIds:gf.relDisagreeMsgIds)} data-skin-decoration={kind} data-skin-selected={isSelected} data-msgid={gf.relMsgId}
              data-jump-msgids={(kind==='agree'?gf.relAgreeMsgIds:gf.relDisagreeMsgIds).join(' ')} data-jump-visual-msgids={gf.relMsgId} data-rel-overlay="true"
              onClick={ev=>{ev.stopPropagation();}}
              onDoubleClick={ev=>{ev.stopPropagation();onDecorationDoubleClick?.(ev,gf.relMsgId,kind);}}
              title={t('{0}：点击图标快速发送，点击数字区域切换选中，双击进入临时分类', kind==="agree"?t('赞同'):t('反对'))}
              style={{position:"absolute",left:gfDecLeft+EDGE_HINT_W+DEC_GAP,top:gfDecTop,width:DEC_W,height:DEC_H,zIndex:7,
                background:isSelected?"var(--surface-fbbf24)":bgColor,color:isSelected?"var(--ink-111827)":"var(--ink-fff)",borderRadius:4,display:"flex",alignItems:"center",
                fontSize:11,pointerEvents:"auto",boxShadow:isSelected?"0 2px 6px var(--shadow-rgba-0-0-0-0-5)":"0 2px 6px var(--shadow-rgba-0-0-0-0-5)",border:isSelected?"2px solid var(--line-fbbf24)":"1px solid var(--line-rgba-255-255-255-0-08)",
                overflow:"hidden"}}>
              <div onClick={ev=>{ev.stopPropagation();onDecorationIconClick?.(gf.relMsgId,kind);}}
                style={{width:DEC_ICON_W,height:"100%",display:"flex",alignItems:"center",justifyContent:"center",
                  cursor:"pointer",flexShrink:0,background:"var(--surface-rgba-0-0-0-0-15)",fontSize:12}}
                title={t('点击：快速发送{0}', kind==="agree"?t('赞同'):t('反对'))}>{icon}</div>
              <div onClick={ev=>{ev.stopPropagation();onDecorationBodyClick?.(ev,gf.relMsgId,kind);}}
                style={{flex:1,height:"100%",display:"flex",alignItems:"center",justifyContent:"center",gap:2,cursor:"pointer"}}>
                <span style={{fontWeight:700}}>{count}</span>
                <span style={{fontSize:9,opacity:0.85}}>{label}</span>
              </div>
            </div>
          );
          gfDecTop+=DEC_H+DEC_GAP;
        }
        return <React.Fragment key={`gf-dec-${gf.relMsgId}`}>{nodes}</React.Fragment>;
      })}

      {/* TAG decoration labels — aggregated by label text, interactive */}
      {Object.entries(tagDecorationsByMsg).map(([_mid,groups])=>{
        if(!visibleDecorationIds.has(_mid))return null;
        const reviewLeft=groups.reduce((right,item)=>Math.max(right,item.rect.x+item.rect.width+2*DEC_RIGHT_GAP+
          getDecorationColumnWidth(item.relAgreeCount>0||item.relDisagreeCount>0)),0);
        return groups.map(group=>{
          const count=group.relMsgIds.length;
          const displayLabel=count>1?t('{0}（{1}人）', group.label, count):group.label;
          // Full-size agree/disagree decoration badges to the right of the tag badge, stacked vertically.
          // For icon click: quick-send targeting the first tag relation message in the group.
          // For body click: toggle selection of agree/disagree relations targeting any tag in the group.
          const tagBadgeRight = group.rect.x + group.rect.width;
          const tagIconRelMsgId = group.relMsgIds[0]; // first tag in group for icon-click quick-send
          // Guard: tagIconRelMsgId is always defined here (group.relMsgIds is non-empty when a group exists),
          // but the check ensures TypeScript and runtime safety.
          if (!tagIconRelMsgId) return (
            <React.Fragment key={`tag-${_mid}-${group.label}`}>
              <div
                data-msgid={_mid} data-jump-msgids={[_mid, ...group.relMsgIds].join(' ')} data-rel-overlay="true"
                onClick={ev=>{ev.stopPropagation();onTagBodyClick?.(ev,_mid,group.label,group.relMsgIds);}}
                onDoubleClick={ev=>{ev.stopPropagation();onTagDoubleClick?.(ev,_mid,group.label,group.relMsgIds);}}
                data-skin-tag="true" data-skin-selected={group.relMsgIds.some(isRelWholeSel)} {...skinForGroup(group.relMsgIds)} title={t('标注：{0}（{1}人）；单击选中，双击进入临时分类', group.label, count)}
                style={{position:"absolute",left:group.rect.x-TAG_HIT_PAD_X,top:group.rect.y-TAG_HIT_PAD,
                  width:group.rect.width+2*TAG_HIT_PAD_X,height:group.rect.height+2*TAG_HIT_PAD,
                  zIndex:7,cursor:"pointer",pointerEvents:"auto",background:"transparent",
                  display:"flex",alignItems:"center",justifyContent:"center",
                  padding:`${TAG_HIT_PAD}px ${TAG_HIT_PAD_X}px`,boxSizing:"border-box"}}>
                <span style={{display:"inline-flex",alignItems:"center",justifyContent:"center",
                  width:group.rect.width,height:group.rect.height,boxSizing:"border-box",
                  background:"var(--surface-rgba-180-150-0-0-85)",color:"var(--ink-fff)",borderRadius:3,
                  fontSize:10,padding:"0 4px",boxShadow:"0 1px 4px var(--shadow-rgba-0-0-0-0-4)",
                  border:"1px solid var(--line-rgba-255-255-255-0-15)",
                  whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>
                  🏷{displayLabel}
                </span>
              </div>
            </React.Fragment>
          );
          return (
            <React.Fragment key={`tag-${_mid}-${group.label}`}>
              <div
                data-msgid={_mid} data-jump-msgids={[_mid, ...group.relMsgIds].join(' ')} data-rel-overlay="true"
                onClick={ev=>{ev.stopPropagation();onTagBodyClick?.(ev,_mid,group.label,group.relMsgIds);}}
                onDoubleClick={ev=>{ev.stopPropagation();onTagDoubleClick?.(ev,_mid,group.label,group.relMsgIds);}}
                data-skin-tag="true" data-skin-selected={group.relMsgIds.some(isRelWholeSel)} {...skinForGroup(group.relMsgIds)} title={t('标注：{0}（{1}人）；单击选中，双击进入临时分类', group.label, count)}
                style={{position:"absolute",left:group.rect.x-TAG_HIT_PAD_X,top:group.rect.y-TAG_HIT_PAD,
                  width:group.rect.width+2*TAG_HIT_PAD_X,height:group.rect.height+2*TAG_HIT_PAD,
                  zIndex:7,cursor:"pointer",pointerEvents:"auto",background:"transparent",
                  display:"flex",alignItems:"center",justifyContent:"center",
                  padding:`${TAG_HIT_PAD}px ${TAG_HIT_PAD_X}px`,boxSizing:"border-box"}}>
                <span style={{display:"inline-flex",alignItems:"center",justifyContent:"center",
                  width:group.rect.width,height:group.rect.height,boxSizing:"border-box",
                  background:"var(--surface-rgba-180-150-0-0-85)",color:"var(--ink-fff)",borderRadius:3,
                  fontSize:10,padding:"0 4px",boxShadow:"0 1px 4px var(--shadow-rgba-0-0-0-0-4)",
                  border:"1px solid var(--line-rgba-255-255-255-0-15)",
                  whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>
                  🏷{displayLabel}
                </span>
              </div>
              {/* Full-size AGREE/DISAGREE decoration badges on this TAG relation group, stacked vertically */}
              {(group.relAgreeCount>0||group.relDisagreeCount>0||hasNestedReviews(group.relMsgIds))&&renderDecorationToggle(group.relMsgIds,
                {position:'absolute',left:tagBadgeRight+DEC_RIGHT_GAP,top:group.rect.y+(group.rect.height-EDGE_HINT_W)/2,zIndex:8})}
              {renderNestedReviews(group.relMsgIds,_mid,reviewLeft,group.rect.y)}
              {(()=>{
                if(!group.relMsgIds.some(id=>visibleDecorationIds.has(id)))return null;
                const tagDecLeft=tagBadgeRight+DEC_RIGHT_GAP+EDGE_HINT_W+DEC_GAP;
                let curTop=group.rect.y+Math.floor((group.rect.height-DEC_H)/2);
                return (["agree","disagree"] as const).map(kind=>{
                  const cnt=kind==="agree"?group.relAgreeCount:group.relDisagreeCount;
                  if (cnt<=0) return null;
                  const selectedDecorationIds=kind==="agree"?group.relAgreeMsgIds:group.relDisagreeMsgIds;
                  const isDecorationSel=selectedDecorationIds.some(isRelWholeSel);
                  const top=curTop; curTop+=DEC_H+DEC_GAP;
                  const bgColor=kind==="agree"?"var(--ink-rgba-2-150-80-0-9)":"var(--ink-rgba-200-40-40-0-9)";
                  const icon=<ThemeIcon name={kind} fallback={kind==="agree"?"👍":"👎"} />;
                  const label=kind==="agree"?t('赞'):t('反');
                  return (
                    <div key={`tag-dec-${kind}-${_mid}-${group.label}`} {...skinForGroup(selectedDecorationIds)} data-skin-decoration={kind} data-skin-selected={isDecorationSel} data-msgid={tagIconRelMsgId} data-jump-msgids={selectedDecorationIds.join(' ')}
                      data-jump-visual-msgids={[...group.relMsgIds, ...selectedDecorationIds].join(' ')} data-rel-overlay="true"
                      onClick={ev=>{ev.stopPropagation();}}
                      onDoubleClick={ev=>{ev.stopPropagation();onDecorationDoubleClick?.(ev,tagIconRelMsgId,kind);}}
                      title={t('{0}：点击图标快速发送，点击数字区域切换选中，双击进入临时分类', kind==="agree"?t('赞同'):t('反对'))}
                      style={{position:"absolute",left:tagDecLeft,top:top,width:DEC_W,height:DEC_H,zIndex:7,
                        background:bgColor,color:"var(--ink-fff)",borderRadius:4,display:"flex",alignItems:"center",
                        fontSize:11,pointerEvents:"auto",boxShadow:isDecorationSel?"0 2px 6px var(--shadow-rgba-0-0-0-0-5)":"0 2px 6px var(--shadow-rgba-0-0-0-0-5)",border:isDecorationSel?"2px solid var(--line-fbbf24)":"1px solid var(--line-rgba-255-255-255-0-08)",
                        overflow:"hidden"}}>
                      <div onClick={ev=>{ev.stopPropagation();onDecorationIconClick?.(tagIconRelMsgId,kind);}}
                        style={{width:DEC_ICON_W,height:"100%",display:"flex",alignItems:"center",justifyContent:"center",
                          cursor:"pointer",flexShrink:0,background:"var(--surface-rgba-0-0-0-0-15)",fontSize:12}}
                        title={t('点击：快速发送{0}', kind==="agree"?t('赞同'):t('反对'))}>{icon}</div>
                      <div onClick={ev=>{ev.stopPropagation();onDecorationBodyClick?.(ev,tagIconRelMsgId,kind);}}
                        style={{flex:1,height:"100%",display:"flex",alignItems:"center",justifyContent:"center",gap:2,cursor:"pointer"}}>
                        <span style={{fontWeight:700}}>{cnt}</span>
                        <span style={{fontSize:9,opacity:0.85}}>{label}</span>
                      </div>
                    </div>
                  );
                });
              })()}
            </React.Fragment>
          );
        });
      })}

      {/* Decoration badges (agree/disagree) — right side, with icon + body areas */}
      {(()=>{
        const frames=new Set([...visibleArrangeFrames,...visibleGroupFrames].map(frame=>frame.relMsgId));
        return Object.entries(decorationToggleRects).map(([id,rect])=>frames.has(id)?null:renderDecorationToggle(id,
          {position:'absolute',left:rect.x,top:rect.y,zIndex:8}));
      })()}
      {decorationRectsState&&decorationsByMsgState&&Object.entries(decorationRectsState).map(([,v])=>{
        if(!visibleDecorationIds.has(v.messageId))return null;
        const counts=decorationsByMsgState[v.messageId]; if (!counts) return null;
        const cnt=v.kind==="agree"?counts.agreeCount:counts.disagreeCount;
        const baseBg=v.kind==="agree"?"var(--surface-rgba-2-150-80-0-9)":"var(--surface-rgba-200-40-40-0-9)";
        const icon=<ThemeIcon name={v.kind} fallback={v.kind==="agree"?"👍":"👎"} />;
        const decKey=`${v.messageId}::${v.kind}`;
        const isSel=selectedDecorations?.has(decKey)??false;
        const bgColor=isSel
          ? "var(--ink-rgba-91-65-0-0-55)"
          : baseBg;
        const borderStyle=isSel
          ?"2px solid var(--line-fbbf24)"
          :"1px solid var(--line-rgba-255-255-255-0-08)";
        const shadowStyle=isSel
          ?"0 2px 8px var(--shadow-rgba-251-191-36-0-35)"
          :"0 2px 6px var(--shadow-rgba-0-0-0-0-5)";
        return (
          <div key={`dec-${v.key}`} {...skinForGroup(edges.filter(edge=>edge.relationType===v.kind&&edge.to.messageId===v.messageId).map(edge=>edge.relationMessageId))} data-skin-decoration={v.kind} data-skin-selected={isSel}
            data-msgid={v.messageId}
            data-jump-msgids={edges
              .filter(edge => edge.relationType === v.kind && edge.to.messageId === v.messageId)
              .map(edge => edge.relationMessageId)
              .join(' ') || undefined}
            data-rel-overlay="true"
            onClick={ev=>{ev.stopPropagation();}}
            onDoubleClick={ev=>{ev.stopPropagation();onDecorationDoubleClick?.(ev,v.messageId,v.kind);}}
            title={t('{0}{1}：点击图标快速发送，点击数字区域切换选中，双击进入临时分类', v.kind==="agree"?t('赞同'):t('反对'), isSel?t('（已选中）'):"")}
            style={{position:"absolute",left:v.rect.x,top:v.rect.y,width:v.rect.width,height:v.rect.height,zIndex:7,
              background:bgColor,color:"var(--ink-fff)",borderRadius:4,display:"flex",alignItems:"center",
              fontSize:11,pointerEvents:"auto",boxShadow:shadowStyle,border:borderStyle,
              overflow:"hidden"}}>
            {/* Icon area: click = quick send */}
            <div
              onClick={ev=>{ev.stopPropagation();onDecorationIconClick?.(v.messageId,v.kind);}}
              style={{width:DEC_ICON_W,height:"100%",display:"flex",alignItems:"center",justifyContent:"center",
                cursor:"pointer",flexShrink:0,background:"var(--surface-rgba-0-0-0-0-15)",fontSize:12}}
              title={t('点击：快速发送{0}', v.kind==="agree"?t('赞同'):t('反对'))}>
              {icon}
            </div>
            {/* Body area: click = toggle selection */}
            <div
              onClick={ev=>{ev.stopPropagation();onDecorationBodyClick?.(ev,v.messageId,v.kind);}}
              style={{flex:1,height:"100%",display:"flex",alignItems:"center",justifyContent:"center",
                gap:2,cursor:"pointer"}}>
              <span style={{fontWeight:700}}>{cnt}</span>
              <span style={{fontSize:9,opacity:0.85}}>{v.kind==="agree"?t('赞'):t('反')}</span>
            </div>
          </div>
        );
      })}

      {/* Inline annotations and review votes share the host message’s decoration control. */}
      {Array.from(inlineBadgesByMsg.entries()).map(([targetId, badges]) => {
        if(!visibleDecorationIds.has(targetId))return null;
        let voteColumn=0;
        return badges.map(badge => {
          if(badge.relKind==='review-vote'){
            const style:React.CSSProperties={position:'absolute',left:badge.rect.x,top:badge.rect.y,width:badge.rect.width,height:badge.rect.height,zIndex:7};
            return badge.reviewGroup
              ? <ReviewVoteBadge key={badge.relMsgId} data-jump-visual-msgids={targetId} group={badge.reviewGroup} onOpen={props.onOpenReviewVotes} style={style}
                  pending={badge.relMsgIds?.some(id=>props.pendingMessageIds?.includes(id))}/>
              : <ReviewVoteLoadStatus key={targetId} data-jump-visual-msgids={targetId} targetId={targetId} label={badge.relLabel} style={{...style,fontSize:11,padding:0}} onLoad={props.onExpandDecorations}/>;
          }
          const isWholeSel = isRelWholeSel(badge.relMsgId);
          const bg = INLINE_BADGE_COLOR[badge.relColor] ?? 'var(--surface-rgba-100-100-120-0-9)';
          const badgeIds=badge.relMsgIds??[badge.relMsgId];
          const voteGroups=badgeIds.flatMap(id=>{
            const votes=relDecByRelMsgState.get(id);
            return votes&&(votes.agreeCount>0||votes.disagreeCount>0)?[{id,votes}]:[];
          });
          let voteLeft=badge.rect.x+badge.rect.width+DEC_RIGHT_GAP*3+EDGE_HINT_W;
          for(const decoration of Object.values(decorationRectsState??{}))if(decoration.messageId===targetId)
            voteLeft=Math.max(voteLeft,decoration.rect.x+decoration.rect.width+DEC_RIGHT_GAP);
          for(const group of tagDecorationsByMsg[targetId]??[]){
            const tagVotes=group.relAgreeCount>0||group.relDisagreeCount>0;
            const expanded=group.relMsgIds.some(id=>visibleDecorationIds.has(id));
            voteLeft=Math.max(voteLeft,group.rect.x+group.rect.width+DEC_RIGHT_GAP
              +(tagVotes?getDecorationColumnWidth(expanded):0)+DEC_RIGHT_GAP);
          }
          const frame=[...visibleArrangeFrames,...visibleGroupFrames].find(item=>item.relMsgId===targetId);
          if(frame&&(frame.relAgreeCount>0||frame.relDisagreeCount>0))
            voteLeft=Math.max(voteLeft,frame.rect.x+frame.rect.width+DEC_RIGHT_GAP+getDecorationColumnWidth(true)+DEC_RIGHT_GAP);
          const firstColumn=voteColumn;
          voteColumn+=voteGroups.length;
          const tooltip = badge.subDetails && badge.subDetails.length > 0
            ? t('{0}\n{1}\n双击查看详情', badge.relLabel, badge.subDetails.map(d => {
                const stLabels: Record<string,string> = { SPAM:t('垃圾'), OFFTOPIC:t('跑题'), LOWVALUE:t('低质'), IMPORTANT:t('重要'), CUSTOM:t('自定义'), YES:t('是'), NO:t('否') };
                return t('  {0}: {1}人', d.customLabel || stLabels[d.subType] || d.subType, d.count);
              }).join('\n'))
            : t('{0}；双击展开操作详情', badge.relLabel);
          return <React.Fragment key={`inline-${badge.relMsgId}`}>
            <div key={`badge-${badge.relMsgId}`} {...skinForGroup(badge.relMsgIds??[badge.relMsgId])} data-skin-decoration="annotation" data-skin-operation={badge.relColor} data-skin-selected={isWholeSel} data-msgid={badge.relMsgId} data-jump-msgids={[badge.relMsgId, ...(badge.relMsgIds ?? [])].join(' ')} data-rel-overlay="true"
              onClick={ev=>{ev.stopPropagation();onInlineBadgeClick?.(ev,badge.relMsgId);}}
              onDoubleClick={ev=>{ev.stopPropagation();onInlineBadgeDoubleClick?.(ev,badge.relMsgId, { relMsgIds: badge.relMsgIds, subDetails: badge.subDetails });}}
              title={tooltip}
              style={{position:"absolute",left:badge.rect.x,top:badge.rect.y,width:badge.rect.width,height:badge.rect.height,
                zIndex:7,boxSizing:'border-box',background:isWholeSel?"var(--surface-fbbf24)":bg,color:isWholeSel?"var(--ink-111827)":"var(--ink-fff)",borderRadius:3,display:"flex",alignItems:"center",justifyContent:"center",
                fontSize:9,pointerEvents:"auto",cursor:"pointer",padding:"0 4px",
                boxShadow:isWholeSel?"0 2px 8px var(--shadow-rgba-251-191-36-0-35)":"0 1px 4px var(--shadow-rgba-0-0-0-0-5)",
                border:isWholeSel?"2px solid var(--line-fbbf24)":"1px solid var(--line-rgba-255-255-255-0-15)",
                whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis",fontWeight:600}}>
              <span style={{minWidth:0,overflow:'hidden',textOverflow:'ellipsis'}}>{badge.relLabel}</span>
              {(voteGroups.length>0||hasNestedReviews(badgeIds))&&renderDecorationToggle(badgeIds,{marginLeft:2,border:0,background:'transparent',color:'inherit'})}
            </div>
            {renderNestedReviews(badgeIds,targetId,voteLeft+voteColumn*(DEC_W+DEC_GAP),badge.rect.y)}
            {voteGroups.flatMap(({id,votes},index)=>{
              if(!visibleDecorationIds.has(id))return [];
              let top=badge.rect.y;
              return (['agree','disagree'] as const).flatMap(kind=>{
                const ids=kind==='agree'?votes.agreeRelMsgIds:votes.disagreeRelMsgIds;
                const count=kind==='agree'?votes.agreeCount:votes.disagreeCount;
                if(!count)return [];
                const y=top;top+=DEC_H+DEC_GAP;
                const selected=ids.some(isRelWholeSel);
                return <div key={`inline-vote-${id}-${kind}`} {...skinForGroup(ids)} data-skin-decoration={kind} data-skin-selected={selected} data-msgid={id} data-jump-msgids={ids.join(' ')} data-rel-overlay="true"
                  onClick={event=>event.stopPropagation()}
                  onDoubleClick={event=>{event.stopPropagation();onDecorationDoubleClick?.(event,id,kind);}}
                  title={t('{0}：点击图标快速发送，点击数字区域切换选中，双击进入临时分类', kind==='agree'?t('赞同'):t('反对'))}
                  style={{position:'absolute',left:voteLeft+(firstColumn+index)*(DEC_W+DEC_GAP),top:y,width:DEC_W,height:DEC_H,zIndex:14,
                    background:selected?'var(--surface-fbbf24)':kind==='agree'?'var(--surface-rgba-2-150-80-0-9)':'var(--surface-rgba-200-40-40-0-9)',color:selected?'var(--ink-111827)':'var(--ink-fff)',
                    display:'flex',alignItems:'center',borderRadius:4,fontSize:11,pointerEvents:'auto',overflow:'hidden',
                    border:selected?'2px solid var(--line-fbbf24)':'1px solid var(--line-rgba-255-255-255-0-08)',boxShadow:'0 2px 6px var(--shadow-rgba-0-0-0-0-5)'}}>
                  <div onClick={event=>{event.stopPropagation();onDecorationIconClick?.(id,kind);}}
                    title={t('点击：快速发送{0}', kind==='agree'?t('赞同'):t('反对'))}
                    style={{width:DEC_ICON_W,height:'100%',display:'flex',alignItems:'center',justifyContent:'center',cursor:'pointer',
                      flexShrink:0,background:'var(--surface-rgba-0-0-0-0-15)',fontSize:12}}><ThemeIcon name={kind} fallback={kind==='agree'?'👍':'👎'} /></div>
                  <div onClick={event=>{event.stopPropagation();onDecorationBodyClick?.(event,id,kind);}}
                    style={{flex:1,height:'100%',display:'flex',alignItems:'center',justifyContent:'center',gap:2,cursor:'pointer'}}>
                    <span style={{fontWeight:700}}>{count}</span><span style={{fontSize:9,opacity:0.85}}>{kind==='agree'?t('赞'):t('反')}</span>
                  </div>
                </div>;
              });
            })}
          </React.Fragment>;
        });
      })}

      {visibleGroupFrames.filter(frame=>(frame.relType==='classify'||frame.relType==='summary')&&!naturalScene.fullFrameIds.includes(frame.relMsgId)&&!collapsedFrameIds.has(frame.relMsgId)).map(frame=><FrameViewportScrollbars key={`viewport-${frame.relMsgId}`}
        id={frame.relMsgId} rect={frame.rect} content={frameViews.contentRects[frame.relMsgId]??frame.rect}
        scroll={frameViews.offsets[frame.relMsgId]??{left:0,top:0}} resized={!!effectiveFrameSizes[frame.relMsgId]}
        onScroll={value=>scrollFrame(frame.relMsgId,value)} onSize={size=>resizeFrame(frame.relMsgId,size)}/>)}
    </div>
  );
  return Object.keys(frameViews.offsets).length?clipFrameScene(canvas,frameClipFor):canvas;
}

export default function GraphView(props: GraphViewProps) {
  const content=props.comparisonPair
    ? <ComparisonGraphPair {...props} />
    : props.comparisonSingle && props.comparisonDisplay
      ? <ComparisonPane side={props.comparisonDisplay}>
          {props.comparisonScopeHeader}
          <div data-comparison-viewport={props.comparisonDisplay} style={{ minWidth: 0, minHeight: 0, overflowX: 'auto', overflowY: 'hidden' }}><GraphViewCanvas {...props} /></div>
        </ComparisonPane>
      : <GraphViewCanvas {...props} />;
  return props.comparisonDisplay&&!props.comparisonSingle
    ?<MessageDisplayHintsScope messageId={props.comparisonTargetId} side={props.comparisonDisplay}>{content}</MessageDisplayHintsScope>:content;
}

