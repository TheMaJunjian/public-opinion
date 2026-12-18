import {DEFAULT_TRACE_DEPTHS} from '../utils/traceRange';
import {targetInvestmentDimension} from '@gonglun/core';
import CardWidthEditor from './graph/CardWidthEditor';
import { lazy, useContext, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { WorkbenchDrawingContext } from '../context/WorkbenchDrawingContext';
import DeferredWorkbench from './DeferredWorkbench';
import RecentWorkbenchViews from './RecentWorkbenchViews';
import { describeUnit as describeVisibleSelection } from '../utils/selectionLabel';
import { isWholeMessageSelection } from '../utils/messageElementSelection';
import type { User } from '../types';
import { getMessageCardContent, getMessageTypeLabel } from '../utils/messageDisplay';
import WorkbenchScrollViewport from './WorkbenchScrollViewport';
import type { DemoMessage, DemoEdge, UnitSelection } from '../utils/modelBridge';
import { isSettlementRecord } from '../utils/modelBridge';
import SendPreviewProgress from './SendPreviewProgress';
import MessageReferenceControl from './MessageReferenceControl';
import MessageConnections from './MessageConnections';
import OperationLogView from './OperationLogView';
import StagedMessageLabel from './StagedMessageLabel';
import StanceReadingReminder from './StanceReadingReminder';
import AboutLink from './AboutLink';
const StanceHistoryPanel = lazy(() => import('./StanceHistoryPanel'));
const AuditLogView = lazy(() => import('./AuditLogView'));
const RevenuePanel = lazy(() => import('./RevenuePanel'));
const noDrawingSubscription=()=>()=>{};
function DrawingReady({children}:{children:(ready:boolean)=>ReactNode}) {
  const drawing=useContext(WorkbenchDrawingContext);
  const ready=useSyncExternalStore(drawing?.subscribe??noDrawingSubscription,()=>!drawing?.pending&&!drawing?.failure);
  return <>{children(ready)}</>;
}

interface DraftGroup {
  messageId: string;
  wholeSelected: boolean;
  wholeUnits: UnitSelection[];
  fragments: UnitSelection[];
}
export interface LocalSendControls {
  enabled: boolean;
  onSend: () => void;
  hint: string;
  feedback?: ReactNode;
  composer?: {
    content: string;
    onContentChange: (value: string) => void;
    placeholder: string;
    readOnly?: boolean;
    disabled?: boolean;
    direction?: 'vertical' | 'horizontal';
    onDirectionChange?: (direction: 'vertical' | 'horizontal') => void;
    settings?: ReactNode;
    secondaryChoices?: { options: string[]; value: string; onChange: (value: string) => void; label: (value: string) => string };
    widthAdjustment?: { width: number; onChange: (width: number) => void };
  };
}

function ComposerTextInput({ content, onContentChange, placeholder, readOnly = false }: {
  content: string; onContentChange: (value: string) => void; placeholder: string; readOnly?: boolean;
}) {
  return <textarea data-guide-message-input="true"
    style={{ width: '100%', minHeight: 80, maxHeight: 220, padding: 4, borderRadius: 4, border: '1px solid var(--line-555)', background: readOnly ? 'var(--surface-1a1a1a)' : 'var(--surface-222)', color: readOnly ? 'var(--ink-666)' : 'var(--ink-eee)', fontSize: 13, resize: 'vertical' }}
    placeholder={placeholder} value={content} readOnly={readOnly} onChange={event => !readOnly && onContentChange(event.target.value)} />;
}

function SecondaryRelationChoices({ options, value, onChange, label }: {
  options: string[]; value: string; onChange: (type: string) => void; label: (type: string) => string;
}) {
  return <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12, flexWrap: 'wrap' }}>
    <span style={{ opacity: 0.85 }}>附加关系：</span>
    {options.map(type => <button type="button" className="workbench-action workbench-choice" key={type} aria-pressed={value === type} onClick={() => onChange(type)}>{label(type)}</button>)}
  </div>;
}

function ComposerSection({ children }: { children: ReactNode }) {
  return <div className="workbench-composer-section" style={{ border: '1px solid var(--line-444)', borderRadius: 6, padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
    <div className="workbench-section-heading" style={{ fontWeight: 600 }}><span className="desk-section-number">04</span><span className="desk-new-title">正文与附加设置</span><span className="desk-legacy-title">输入框（消息与关系设置）</span><AboutLink href="/about.html#guide-composer" className="workbench-help-link" aria-label="正文与附加设置帮助" title="正文与附加设置帮助">?</AboutLink></div>
    {children}
  </div>;
}

interface WorkbenchPanelProps {
  sendPreview?: { active:boolean; phase:'idle'|'preparing'|'sending'; stale:boolean; uncertain:boolean; ready:boolean; canPrepare:boolean; onPreview:()=>Promise<void>; onCancel:()=>void };
  relationChoices?: React.ReactNode;
  contributionGroups:Array<{type:string;label:string;count:number;truth:number|'';value:number|'';total:number}>;
  onContributionChange:(type:string,field:'truth'|'value',value:number|'')=>void;
  // Layout
  rightPanelRef: React.RefObject<HTMLDivElement | null> | React.Ref<HTMLDivElement>;
  leftPanelRef: React.RefObject<HTMLDivElement | null>;
  TOTAL_FLEX: number;
  leftFlex: number;
  minWidth: number;
  maxWidth?: number;
  stickyTop?: number | string;

  // Mode
  isPreviewMode: boolean;
  previewNotice?: string;
  singleSideReview?: { title: string; kind?:'container'|'correction'|'relation'; onExit: () => void };
  isViewerMode?: boolean;
  localEditing?: boolean;
  localReplyEditor?: (renderSend: (controls: LocalSendControls) => ReactNode) => ReactNode;
  hideViewerUser?: boolean;
  viewerUsers?: User[];
  viewerUsername?: string;
  speakerTitlePicker?: ReactNode;
  localMeetingTitle?: string;
  gitFee?: { fee: number; available?: number };
  onViewerUsernameChange?: (username: string) => void;
  viewerAccountBound?: boolean | 'mail' | 'github';
  mailInvitation?: ReactNode;
  onExitViewer?: () => void;

  // Draft
  draftUnits: UnitSelection[];
  draftGroups: DraftGroup[];
  activeTextSelectId: string | null;
  clearDraftAll: () => void;
  removeUnitFromDraft: (unit: UnitSelection) => void;
  commitDraftTo: (side: 'source' | 'target') => void;
  selKey: (u: UnitSelection) => string;

  // Source/Target
  sourceUnits: UnitSelection[];
  targetUnits: UnitSelection[];
  removeUnitFrom: (side: 'source' | 'target', unit: UnitSelection) => void;
  describeUnit: (u: UnitSelection) => string;

  // Trace
  traceDistance: number;
  traceDirection?: import('../utils/traceRange').TraceDirection;
  onTraceDirectionChange?: (direction:import('../utils/traceRange').TraceDirection)=>void;
  traceDepths?: import('../utils/traceRange').TraceDepths;
  onTraceDepthChange?: (side:'up'|'down',value:number)=>void;
  traceReadingControls?: React.ReactNode;
  setTraceDistance?: (fn: (distance: number) => number) => void;
  canSetTrace: boolean;
  canExitTrace: boolean;
  isRelatedView?: boolean;
  getSelectedWholeMessageIds: () => string[];
  lastClickedMessageId: string | null;
  enterTraceMultiple: (ids: string[], opts: { replace: boolean }) => void;
  enterTrace: (id: string, opts: { replace: boolean }) => void;
  exitAllTrace: () => void;
  onNavigateToMessage: (messageId: string) => void;
  currentTraceIds: string[] | null;
  viewCacheOwner?:unknown;

  // Messages & edges
  messages: DemoMessage[];
  edges: DemoEdge[];

  // User
  user: User | null;

  // Relation type
  relationType: string | null;
  setRelationType?: (t: string | null) => void; // used via relationButtons
  secondaryRelationType: string;
  setSecondaryRelationType: (fn: (prev: string) => string) => void;
  hasSecondaryRelationSelector: boolean;
  tagSecondaryOptions: string[];
  correctSecondaryOptions: string[];
  correctionWidth?: number;
  setCorrectionWidth?: (width: number) => void;
  proposalSecondaryOptions: string[];
  isArrangeType: boolean;
  isClassifyType: boolean;
  isSummaryType: boolean;
  isMergeType: boolean;
  joinOnlyAction?: boolean;
  isGovernanceOrOpsType: boolean;
  isTagWithQuickAnnotate: boolean;
  hasTargetsAvailable: boolean;
  draftHasRelationTarget: boolean;
  hasTextContent: boolean;
  secondaryRelationLabel: (t: string) => string;
  replyAdditionalLabel: (st: string) => string;

  // SubType
  subType: string;
  setSubType: (s: string) => void;
  subTypeCustomLabel: string;
  setSubTypeCustomLabel: (s: string) => void;
  subTypeCustomBufferRef: React.MutableRefObject<string>;
  SUB_TYPE_OPTIONS: string[];
  subTypeLabel: (st: string) => string;

  // Label
  relationLabel: string;
  setRelationLabel: (s: string) => void;

  // Text
  newMessageContent: string;
  setNewMessageContent: (s: string) => void;
  composerRefreshKey: number | string;

  // Spending
  recommendationAmount: number | '';
  setRecommendationAmount: (value: number | '') => void;
  stakeAmount: number | '';
  setStakeAmount: (v: number | '') => void;
  relStakeAmount: number | '';
  setRelStakeAmount: (v: number | '') => void;
  availablePoints: number;
  effectiveMinStake: number;
  singleButtonEnabled: boolean;
  singleButtonLabel: string;
  sendValidationLabel: string | null;
  totalConsumption: any;
  stakeFeeAmountRef: React.MutableRefObject<number>;
  subTypeStakeMap: React.MutableRefObject<Record<string, number>>;
  relationStakeMap: React.MutableRefObject<Record<string, number>>;

  // Send
  handleQuickSendAndRelateFromDraftTargets: () => void;
  sendError: string | null;
  sendWarning: string | null;

  // Panels
  showStanceHistory: boolean;
  setShowStanceHistory: (v: boolean) => void;
  showAuditLog: boolean;
  setShowAuditLog: (v: boolean) => void;
  showRevenue: boolean;
  setShowRevenue: (v: boolean) => void;
  scopeMessageId: string;

  // Comparison review
  comparisonMode?: boolean;
  comparisonTargetId?: string | null;
  comparisonTargetIds?: ReadonlySet<string>;
  comparisonSide?: 'agree' | 'disagree';
  comparisonReviewed?: boolean;
  onComparisonSideChange?: (side: 'agree' | 'disagree') => void;
  onComparisonReview?: () => void;
  onComparisonVote?: (side?: 'agree' | 'disagree') => void;
  onReturnToComparisonCategory?: () => void;
  onExitComparison?: () => void;
  comparisonMinStake?: number;

}

export default function WorkbenchPanel(props: WorkbenchPanelProps) {
  const p = props;
  const messageMap = useMemo(() => new Map(p.messages.map(message => [message.id, message])), [p.messages]);
  const describeSelection = (unit: UnitSelection) => describeVisibleSelection(unit, messageMap.get(unit.messageId));
  const collectionContent = (unit: UnitSelection) => {
    if (unit.selection.kind === 'text') return unit.selection.text;
    const message = messageMap.get(unit.messageId);
    const historic = unit.reference?.revision !== undefined && message?.revision !== undefined && unit.reference.revision !== message.revision;
    return isWholeMessageSelection(unit, unit.messageId) && !historic ? undefined : describeSelection(unit);
  };
  const touchStartXRef = useRef<number | null>(null);
  const showContributionControls = !p.isPreviewMode;
  const handlePanelTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    touchStartXRef.current = event.touches.length === 1 ? event.touches[0].clientX : null;
  };
  const handlePanelTouchMove = (event: React.TouchEvent<HTMLDivElement>) => {
    if (event.touches.length !== 1 || touchStartXRef.current === null) {
      touchStartXRef.current = null;
      return;
    }
    const panel = event.currentTarget;
    const documentScroller = document.scrollingElement;
    if (!documentScroller) return;
    const touch = event.touches[0];
    const deltaX = touch.clientX - touchStartXRef.current;
    const panelMax = Math.max(0, panel.scrollWidth - panel.clientWidth);
    const documentMax = Math.max(0, documentScroller.scrollWidth - documentScroller.clientWidth);
    const panelAtEdge = (panel.scrollLeft <= 0 && deltaX > 0) || (panel.scrollLeft >= panelMax - 1 && deltaX < 0);
    if (panelAtEdge && documentMax > 0) {
      const next = Math.max(0, Math.min(documentMax, documentScroller.scrollLeft - deltaX));
      if (next !== documentScroller.scrollLeft) {
        event.preventDefault();
        documentScroller.scrollLeft = next;
      }
    }
    touchStartXRef.current = touch.clientX;
  };
  const handlePanelTouchEnd = () => {
    touchStartXRef.current = null;
  };
  // 悬浮视口承接滚动，真实内容始终自然展开，禁止给内容层添加 height/maxHeight 上限。
  // 可视范围由 WorkbenchScrollViewport 跟随 visualViewport 测量，避免手机缩放后的截短问题。
  const viewportStyle = {
    flex: p.TOTAL_FLEX - p.leftFlex,
    minWidth: p.minWidth,
    maxWidth: p.maxWidth,
    alignSelf: "flex-start",
    position: "sticky" as const,
    top: p.stickyTop ?? 0,
    zIndex: 0,
  };
  const panelStyle = {
    padding: 8,
    display: "flex",
    flexDirection: "column" as const,
    gap: 8,
    boxSizing: "border-box" as const,
    overflowWrap: "anywhere" as const,
  };

  const renderSendControls = (local?: LocalSendControls) => (
    <>
      <div className="desk-section-title"><span className="desk-section-number">05</span>{local ? (p.localMeetingTitle ? '发送发言' : '本地发送') : '投入与费用'}<AboutLink href="/about.html#guide-costs" className="workbench-help-link" aria-label="投入与费用帮助" title="投入与费用帮助">?</AboutLink></div>
      {local && p.gitFee && <small>仓库协议费 {p.gitFee.fee} 点/条
        {p.totalConsumption && ' · 本次预计 ' + (p.totalConsumption.messageCount * p.gitFee.fee) + ' 点'}
        {p.gitFee.available !== undefined && ' · 可用 ' + p.gitFee.available + ' 点'}</small>}
      {!local && showContributionControls && <div data-contribution-policy="true" style={{display:'flex',alignItems:'baseline',gap:8,fontSize:11,color:'var(--ink-94a3b8)',whiteSpace:'nowrap'}}>
        <span style={{flexShrink:0}}>协议费 {p.stakeFeeAmountRef.current} 点/条</span>
        <span>每条消息的真假、价值至少一项大于 0</span>
      </div>}
      <div className="desk-send-controls" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        {!local && showContributionControls && <>
          {[...p.draftUnits,...p.targetUnits,...p.sourceUnits].some(unit=>{const message=messageMap.get(unit.messageId);return message?.restricted||message?.moderation?.status==='rejected'&&!(p.relationType==='operations'&&p.secondaryRelationType==='review');})&&<p role="status">受限消息不能作为来源或目标。请移除选择；作者可从审核入口申请复核。</p>}
          {p.contributionGroups.map(group=><div key={group.type} data-contribution-type={group.type} style={{display:'flex',alignItems:'center',gap:6,padding:'4px 6px',border:'1px solid var(--line-444)',borderRadius:4}}>
            <span style={{fontSize:11}}>{group.label}消息 × {group.count}</span>
            {group.type==='REVIEW_REASON'?<span style={{fontSize:11}}>价值 1 点</span>:(group.type==='REVIEW'?['truth'] as const:['truth','value'] as const).map(field=><label key={field} style={{fontSize:11}}>{group.type==='REVIEW'?'审核押注':field==='truth'?'真假':'价值'}
              <input aria-label={group.type==='REVIEW'?'审核押注投入':`${group.type==='TEXT'?'':group.label}${field==='truth'?'真假':'价值'}投入`} type="number" min={0} max={Math.max(0,p.availablePoints)} value={group[field]}
                disabled={targetInvestmentDimension(group.type)===(field==='truth'?'VALUE':'TRUTH')}
                title={targetInvestmentDimension(group.type)===(field==='truth'?'VALUE':'TRUTH')?'此项固定为 0，投入计入目标消息的另一维度':undefined}
                data-guide-contribution-stake={field==='truth'?'true':undefined}
                onChange={event=>p.onContributionChange(group.type,field,event.target.value===''?'':Math.max(0,Math.min(Number(event.target.value),Math.max(0,p.availablePoints))))}
                style={{width:54,marginLeft:4,padding:'2px 4px',background:'var(--surface-1a1a1a)',color:targetInvestmentDimension(group.type)===(field==='truth'?'VALUE':'TRUTH')?'var(--ink-666)':'var(--ink-eee)',border:'1px solid var(--line-555)',borderRadius:4}}/>
            </label>)}
            <span style={{fontSize:11,color:'var(--ink-94a3b8)'}}>每条同额，小计 {group.total} 点</span>
          </div>)}
          <div className="desk-consumption-summary" data-guide-contribution-consumption={p.totalConsumption ? 'true' : undefined} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className="desk-legacy-fees" style={{ fontSize: 11, color: 'var(--ink-94a3b8)' }}>可用 {p.availablePoints} 点</span>
          {p.totalConsumption && <span className="desk-legacy-fees" style={{ fontSize: 11, color: p.totalConsumption.total > p.availablePoints ? 'var(--ink-f87171)' : 'var(--ink-f59e0b)' }}>
            本次 {p.totalConsumption.messageCount} 条消息，预计 {p.totalConsumption.total} 点（协议费 {p.totalConsumption.protocolFeeTotal} + 真假 {p.totalConsumption.stakeTotal} + 价值 {p.totalConsumption.recommendationTotal}{p.totalConsumption.reviewWagerTotal?` + 审核押注 ${p.totalConsumption.reviewWagerTotal}`:''}{p.totalConsumption.reviewFeeTotal?` + 审核费 ${p.totalConsumption.reviewFeeTotal} + 审核自押 ${p.totalConsumption.reviewDepositTotal}`:''}{p.totalConsumption.delegationRewardStake > 0 ? ` + 委托报酬 ${p.totalConsumption.delegationRewardStake}` : ''}）
          </span>}
          {p.totalConsumption && <dl className="desk-fee-breakdown" aria-label="费用明细">
            <div><dt>协议费</dt><dd>{p.totalConsumption.protocolFeeTotal} 点</dd></div>
            <div><dt>真假投入</dt><dd>{p.totalConsumption.stakeTotal} 点</dd></div>
            <div><dt>价值投入</dt><dd>{p.totalConsumption.recommendationTotal} 点</dd></div>
            {!!p.totalConsumption.reviewWagerTotal&&<div><dt>审核押注</dt><dd>{p.totalConsumption.reviewWagerTotal} 点</dd></div>}
            {!!(p.totalConsumption.reviewFeeTotal||p.totalConsumption.reviewDepositTotal)&&<><div><dt>审核费</dt><dd>{p.totalConsumption.reviewFeeTotal} 点</dd></div><div><dt>审核自押</dt><dd>{p.totalConsumption.reviewDepositTotal} 点（押通过，参与盈亏，不计审核票）</dd></div></>}
            {p.totalConsumption.delegationRewardStake > 0 && <div><dt>委托报酬</dt><dd>{p.totalConsumption.delegationRewardStake} 点</dd></div>}
            <div data-over-budget={p.totalConsumption.total > p.availablePoints || undefined}><dt>合计 · {p.totalConsumption.messageCount} 条消息</dt><dd>{p.totalConsumption.total} 点</dd></div>
          </dl>}
          </div>
        </>}
        <div className="desk-submit-bar">
        {!local && p.sendPreview?.active && <div className="desk-send-preview-status" data-send-preview="true" role="status">
          <strong>{p.sendPreview.uncertain ? '发送结果待核对' : '发送预览 · 尚未发送'}</strong>
          <span>{p.sendPreview.uncertain ? '请再次确认以核对结果，当前输入会保留。' : p.sendPreview.stale ? '输入或消息已有变化，请更新预览。' : '可继续编辑，确认发送后才会发布。'}</span>
        </div>}
        {!local && <span className="desk-send-balance">预计 {p.totalConsumption?.total ?? '—'} 点 · 可用 {p.availablePoints} 点</span>}
        {!local && p.sendPreview && (p.sendPreview.active || p.sendPreview.phase !== 'idle') && <button className="workbench-action" type="button" disabled={p.sendPreview.phase === 'sending'} onClick={p.sendPreview.onCancel}
          style={{padding:'4px 12px',borderRadius:4,border:'1px solid var(--line-666)',background:'var(--surface-333)',color:'var(--ink-eee)'}}>退出预览</button>}
        <DrawingReady>{drawingReady=>{
          const canSubmitDraft = p.singleButtonEnabled && !p.isPreviewMode && (!p.sendPreview || p.sendPreview.phase === 'idle');
          const enabled=local ? local.enabled && !p.isPreviewMode : p.sendPreview?.active
            ? !p.isPreviewMode && p.sendPreview.phase === 'idle' && p.sendPreview.ready && drawingReady : canSubmitDraft;
          return <>
            {!local && p.sendPreview && <button className="workbench-action" type="button" disabled={!canSubmitDraft || !p.sendPreview.canPrepare || !drawingReady}
              onClick={() => void p.sendPreview?.onPreview()} style={{padding:'4px 12px',borderRadius:4,border:'1px solid var(--line-666)',background:'var(--surface-333)',color:'var(--ink-eee)'}}>
              {p.sendPreview.active ? '更新预览' : '预览'}
            </button>}
            <button className="workbench-action" data-guide-send="true" data-guide-text-message-send="true" onClick={() => { if (local) { local.onSend(); return; } window.dispatchEvent(new Event('guide-send-selected')); p.handleQuickSendAndRelateFromDraftTargets(); }} disabled={!enabled}
              style={{ padding: "4px 14px", borderRadius: 4, border: "1px solid var(--line-666)", background: enabled ? "var(--surface-0b84ff)" : "var(--surface-333)", color: enabled ? "var(--ink-fff)" : "var(--ink-777)", cursor: enabled ? "pointer" : "default", fontSize: 13, fontWeight: 600, flexShrink: 0 }}>
              {!local && p.sendPreview?.active ? '确认发送' : '发送'}
            </button>
          </>;
        }}</DrawingReady>
        <span className="desk-send-hint" data-duplicates-validation={!local && p.singleButtonLabel === p.sendValidationLabel || undefined} style={{ fontSize: 11, color: "var(--ink-fff)" }}>{local ? local.hint : p.singleButtonLabel}</span>
        </div>
      </div>
      {!local && (p.sendValidationLabel
        ? <div style={{ color: "var(--ink-fbbf24)", fontSize: 11, marginTop: 4 }}>{p.sendValidationLabel}</div>
        : p.sendError && <div style={{ color: "var(--ink-f87171)", fontSize: 11, marginTop: 4 }}>{p.sendError}</div>)}
      {!local && p.sendWarning && <div style={{ color: "var(--ink-fbbf24)", fontSize: 11, marginTop: 4 }}>⚠️ {p.sendWarning}</div>}
      {local?.feedback}
      {!local && <StanceReadingReminder relationType={p.relationType} secondaryRelationType={p.secondaryRelationType} targetIds={(p.draftUnits.length?p.draftUnits:p.targetUnits).map(unit=>unit.messageId)}/>}
    </>
  );
  const renderMessageConnections = () => p.lastClickedMessageId && messageMap.has(p.lastClickedMessageId) && !isSettlementRecord(messageMap.get(p.lastClickedMessageId)) && <section aria-label="消息关联" data-selected-message-connections={p.lastClickedMessageId}
    style={{padding:8,border:'1px solid var(--line-475569)',borderRadius:6,fontSize:12}}>
    <div>当前消息：<MessageReferenceControl messageId={p.lastClickedMessageId} type={getMessageTypeLabel(messageMap.get(p.lastClickedMessageId))}
      summary={getMessageCardContent(messageMap.get(p.lastClickedMessageId))} onNavigate={p.onNavigateToMessage} wholeMessage={false}/></div>
    <MessageConnections key={p.lastClickedMessageId} messageId={p.lastClickedMessageId} messages={p.messages} edges={p.edges} defaultOpen onNavigate={p.onNavigateToMessage}/>
  </section>;
  const renderLocalComposer = (controls: LocalSendControls) => <><ComposerSection>
    {controls.composer && <fieldset disabled={controls.composer.disabled} style={{ border: 0, padding: 0, margin: 0, minWidth: 0, display: 'grid', gap: 6 }}>
      {controls.composer.secondaryChoices && <SecondaryRelationChoices {...controls.composer.secondaryChoices} />}
      {controls.composer.direction && <SecondaryRelationChoices options={['vertical', 'horizontal']} value={controls.composer.direction}
        onChange={direction => { if (direction === 'vertical' || direction === 'horizontal') controls.composer?.onDirectionChange?.(direction); }} label={p.secondaryRelationLabel} />}
      {controls.composer.widthAdjustment && <CardWidthEditor {...controls.composer.widthAdjustment} />}
      {controls.composer.settings}
      {!controls.composer.widthAdjustment && <ComposerTextInput content={controls.composer.content} onContentChange={controls.composer.onContentChange}
        placeholder={controls.composer.placeholder} readOnly={controls.composer.readOnly} />}
    </fieldset>}
    {renderSendControls(controls)}
  </ComposerSection>{renderMessageConnections()}</>;
  const isComparison = !p.singleSideReview && Boolean(p.comparisonMode || p.comparisonReviewed);
  const comparisonDraft = p.draftUnits.length === 1 && p.draftUnits[0].selection.kind === 'whole'
    ? p.draftUnits[0]
    : null;
  const comparisonTarget = p.messages.find(message => message.id === (p.comparisonTargetId ?? comparisonDraft?.messageId ?? null));
  const comparisonCanReview = Boolean(comparisonDraft && comparisonTarget
    && isWholeMessageSelection(comparisonDraft, comparisonDraft.messageId)
    && comparisonDraft.messageId === comparisonTarget.id && p.comparisonTargetIds?.has(comparisonDraft.messageId));
  const renderComparisonHeader = () => isComparison && (
    <div style={{ border: "1px solid var(--line-444)", borderRadius: 6, padding: 8, display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ fontWeight: 600 }}>对比审阅</div>
      <div style={{ fontSize: 12, opacity: 0.8 }}>{comparisonTarget ? `当前目标：${comparisonTarget.author} · ${comparisonTarget.content || comparisonTarget.id}` : "请在左侧选择目标消息"}</div>
      <div style={{ fontSize: 12, opacity: 0.8 }}>一次审阅一条消息，两侧展开受影响消息所在的分类框架。</div>
      {!p.comparisonReviewed && <button className="workbench-action" disabled={!comparisonCanReview} onClick={p.onComparisonReview} style={{ padding: "5px 8px", borderRadius: 4, border: "1px solid var(--line-38bdf8)", background: "var(--surface-123047)", color: "var(--ink-7dd3fc)", cursor: comparisonCanReview ? "pointer" : "default", opacity: comparisonCanReview ? 1 : 0.5 }}>
        审阅
      </button>}
      {p.comparisonReviewed && p.isViewerMode && <div style={{ padding: "6px 8px", border: "1px solid var(--line-475569)", borderRadius: 4, background: "var(--surface-111827)", color: "var(--ink-cbd5e1)", fontSize: 12 }}>
        {p.localReplyEditor ? '当前为本地阅览，可在下方建立回复、组织或反对关系，不会发布到公论。' : '当前为只读对比审阅状态，可查看赞同后与反对后的结构，不支持发送关系或消息。'}
      </div>}
      {p.comparisonReviewed && <button className="workbench-action" onClick={p.onReturnToComparisonCategory} style={{ padding: "5px 8px", borderRadius: 4, border: "1px solid var(--line-38bdf8)", background: "var(--surface-123047)", color: "var(--ink-7dd3fc)", cursor: "pointer" }}>
        返回对比消息
      </button>}
      <button className="workbench-action" onClick={p.onExitComparison} style={{ padding: "5px 8px", borderRadius: 4, border: "1px solid var(--line-666)", background: "var(--surface-333)", color: "var(--ink-eee)", cursor: "pointer" }}>
        退出对比
      </button>
    </div>
  );

  return (
    <>
    {!p.isViewerMode && p.sendPreview && <SendPreviewProgress phase={p.sendPreview.phase} active={p.sendPreview.active}/>}
    <WorkbenchScrollViewport ref={p.rightPanelRef as React.Ref<HTMLDivElement>} className="workbench-right-panel" role="region" aria-label="发言与关系操作" tabIndex={-1} onTouchStart={handlePanelTouchStart} onTouchMove={handlePanelTouchMove} onTouchEnd={handlePanelTouchEnd} onTouchCancel={handlePanelTouchEnd} data-guide-right-panel="true" data-workbench-scroll-panel="true" data-workbench-panel-surface="true" style={viewportStyle}>
    <div className="workbench-operation-panel" data-workbench-panel-content="true" style={panelStyle}>
      {p.singleSideReview && <div role="region" aria-label="单侧对比" style={{ border: "1px solid var(--line-444)", borderRadius: 6, padding: 8, display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ fontWeight: 600 }}>{p.singleSideReview.kind==='correction'?'更正查看':p.singleSideReview.kind==='relation'?'消息效果查看':'容器查看'}</div>
        <div style={{ fontSize: 12, opacity: 0.8 }}>当前目标：{p.singleSideReview.title}</div>
      </div>}
      {!!p.currentTraceIds?.length && <div role="group" aria-label="追溯起点" data-trace-origins={JSON.stringify(p.currentTraceIds)} style={{fontSize:12,display:'flex',flexDirection:'column',gap:6}}>
        <span style={{color:'var(--ink-94a3b8)'}}>追溯起点</span>
        {p.currentTraceIds.map(id=>{const message=messageMap.get(id),summary=getMessageCardContent(message)||id;
          return <div key={id} style={{padding:'5px 8px',border:'1px solid var(--line-444)',borderRadius:4,background:'var(--surface-222)'}}>
            <MessageReferenceControl messageId={id} type={getMessageTypeLabel(message)} summary={summary} initialView="summary"
              onNavigate={p.onNavigateToMessage} navigateLabel={`跳转到追溯起点 ${id}`} wholeMessage={false}/>
          </div>;
        })}
      </div>}
      <RecentWorkbenchViews ownerKey={p.viewCacheOwner??p.scopeMessageId} viewKey={p.traceReadingControls?'reading':'none'} limit={2}>
        {p.traceReadingControls}
      </RecentWorkbenchViews>
      {(p.singleSideReview || p.canExitTrace) && <button className="workbench-action" onClick={p.canExitTrace ? p.exitAllTrace : p.singleSideReview?.onExit}
        style={{ padding: '5px 8px', borderRadius: 4, border: '1px solid var(--line-666)', background: 'var(--surface-333)', color: 'var(--ink-eee)', cursor: 'pointer' }}
        title={p.canExitTrace ? '退出全部追溯并恢复进入第一次追溯前的现场' : '退出当前查看'}>{p.singleSideReview || p.isRelatedView ? '退出查看' : '退出追溯'}</button>}
      {p.isViewerMode && <div style={{ border: "1px solid var(--line-444)", borderRadius: 6, padding: 8, display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{p.localMeetingTitle ?? (p.localEditing ? '本地讨论记录' : p.localReplyEditor ? '知乎文档阅览' : '公论文档阅览')}</span>
          {!p.localReplyEditor && !p.hideViewerUser && <label style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--ink-cbd5e1)", fontSize: 12 }}>
            {p.viewerAccountBound === 'github' ? 'GitHub 用户名' : p.viewerAccountBound === 'mail' ? '入会显示名' : p.viewerAccountBound ? '公论账号' : p.localEditing ? '本地发言人' : '当前用户'}
            <input
              list={p.viewerAccountBound ? undefined : 'viewer-user-options'}
              readOnly={!!p.viewerAccountBound}
              placeholder={p.viewerAccountBound === 'github' ? '匿名只读' : p.localEditing ? "输入或选择发言人" : "输入用户名"}
              value={p.viewerUsername ?? ""}
              onChange={event => p.onViewerUsernameChange?.(event.target.value)}
              style={{ flex: 1, minWidth: 120, padding: "5px 8px", borderRadius: 4, border: "1px solid var(--line-666)", background: "var(--surface-222)", color: "var(--ink-eee)", fontSize: 12 }}
            />
            <datalist id="viewer-user-options">
              {(p.viewerUsers ?? []).map(viewer => <option key={viewer.id} value={viewer.username} />)}
            </datalist>
          </label>}
        </div>
        {p.speakerTitlePicker}
        <button className="workbench-action" onClick={p.onExitViewer} style={{ width: "100%", boxSizing: "border-box", padding: "5px 12px", borderRadius: 4, border: "1px solid var(--line-f59e0b)", background: "var(--surface-2a1a00)", color: "var(--ink-f59e0b)", fontSize: 12, cursor: "pointer" }}>退出阅览</button>
        {p.localEditing && <p style={{ margin: 0, fontSize: 12 }}>{p.localMeetingTitle
          ? p.viewerAccountBound === 'github' ? (p.viewerUsername ? '消息以当前 GitHub 账号署名，保存到此 Issue。' : '公开讨论可匿名阅读。在“会议交换”中连接 GitHub 账号后即可发言。')
          : p.viewerAccountBound === 'mail' ? '发言和回复将保存到讨论的归档邮箱。' : '填写发言人署名后可撰写发言和回复。在“会议交换”中查看同步状态。'
          : '可输入新发言人或选择已有参与者。编辑只保存在本机，下载阅览文件可保存或分享讨论记录。'}</p>}
      </div>}
      {renderComparisonHeader()}
      {p.isPreviewMode && !p.singleSideReview && (
        <div style={{ border: "1px solid var(--line-856404)", borderRadius: 6, padding: "8px 12px", background: "var(--surface-3d3200)", color: "var(--ink-ffc107)", fontSize: 13, fontWeight: 600 }}>
          {p.previewNotice ?? '⚠ 预览模式 — 该分类已被反对，无法发送消息或修改'}
        </div>
      )}
      <div data-guide-selection-staging="true" className="desk-staging" data-empty={p.draftUnits.length === 0 && !p.activeTextSelectId} style={{ border: "1px solid var(--line-444)", borderRadius: 6, padding: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6, alignItems: "center" }}>
          <div style={{ fontWeight: 600 }}><span className="desk-section-number">01</span>选择暂存区<AboutLink href="/about.html#guide-selection" className="workbench-help-link" aria-label="选择暂存区帮助" title="选择暂存区帮助">?</AboutLink></div>
          <div style={{ display: "flex", gap: 8, fontSize: 12 }}>
            <button className="workbench-action" onClick={p.clearDraftAll} disabled={p.draftUnits.length === 0 && !p.activeTextSelectId}
              style={{ padding: "2px 8px", borderRadius: 4, border: "1px solid var(--line-666)", background: p.draftUnits.length === 0 && !p.activeTextSelectId ? "var(--surface-333)" : "var(--surface-444)", color: p.draftUnits.length === 0 && !p.activeTextSelectId ? "var(--ink-777)" : "var(--ink-fff)", cursor: p.draftUnits.length === 0 && !p.activeTextSelectId ? "default" : "pointer" }}>
              清空
            </button>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <button className="workbench-action" onClick={() => { const selWhole = p.getSelectedWholeMessageIds(); if (selWhole.length > 0) p.enterTraceMultiple(selWhole, { replace: false }); else if (p.lastClickedMessageId) p.enterTrace(p.lastClickedMessageId, { replace: false }); }} disabled={!p.canSetTrace}
                style={{ padding: "2px 8px", borderRadius: 4, border: "1px solid var(--line-666)", background: p.canSetTrace ? "var(--surface-444)" : "var(--surface-333)", color: p.canSetTrace ? "var(--ink-fff)" : "var(--ink-777)", cursor: p.canSetTrace ? "pointer" : "default" }}>
                设为追溯消息
              </button>
            </div>
          </div>
        </div>

        {p.canExitTrace && <div style={{ display: "flex", gap: 8, alignItems: "center",flexWrap:'wrap' }}>
          {(['up','down'] as const).map(side=>{const name=side==='up'?'向上':'向下',value=p.traceDepths?.[side]??DEFAULT_TRACE_DEPTHS[side];
            return <label key={side} style={{display:'flex',alignItems:'center',gap:5,fontSize:12}}>
              {name}（{side==='up'?'前因／依据':'后续／影响'}）
              <button className="workbench-action" type="button" aria-label={`减少${name}追溯距离`} disabled={value===0} onClick={()=>p.onTraceDepthChange?.(side,value-1)}>−</button>
              <input type="number" aria-label={`${name}追溯距离`} min={0} max={8} value={value} onChange={event=>p.onTraceDepthChange?.(side,Number(event.target.value))}
                style={{width:45,padding:'3px 4px',background:'var(--surface-222)',color:'var(--ink-fff)',border:'1px solid var(--line-666)',borderRadius:4}}/>
              <button className="workbench-action" type="button" aria-label={`增加${name}追溯距离`} disabled={value===8} onClick={()=>p.onTraceDepthChange?.(side,value+1)}>+</button>
            </label>;})}
          <span style={{fontSize:11,color:'var(--ink-94a3b8)'}}>0 为关闭该方向，最大 8</span>
        </div>}

        {p.draftGroups.length === 0 ? (
          <div className="desk-empty-hint" style={{ fontSize: 12, opacity: 0.6, marginTop: 8 }}>当前未选择任何候选。</div>
        ) : (
          <ul style={{ listStyle: "none", paddingLeft: 0, margin: 0, maxHeight: 220, overflow: "auto", fontSize: 12, marginTop: 8 }}>
            {p.draftGroups.map(g => (
              <li key={`DG-${g.messageId}`} style={{ borderBottom: "1px solid var(--line-333)", paddingBottom: 6, marginBottom: 6 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                  <StagedMessageLabel messageId={g.messageId} message={messageMap.get(g.messageId)} onNavigate={p.onNavigateToMessage} wholeMessage={g.wholeSelected} status={g.wholeSelected ? '已选择整条' : `已选择 ${g.fragments.length} 处`} />
                  {g.wholeSelected && <button className="workbench-action" onClick={() => g.wholeUnits.forEach(p.removeUnitFromDraft)} style={{ fontSize: 10, padding: "0 6px", borderRadius: 4, border: "1px solid var(--line-666)", background: "var(--surface-333)", color: "var(--ink-eee)", cursor: "pointer" }}>删除整条</button>}
                </div>
                {g.fragments.length > 0 && (
                  <ul style={{ listStyle: "disc", marginLeft: 18, marginTop: 2, marginBottom: 0 }}>
                    {g.fragments.map(u => {
                      const label = describeSelection(u);
                      return (
                        <li key={p.selKey(u)} style={{ display: "flex", gap: 8, justifyContent: "space-between", alignItems: "center" }}>
                          <StagedMessageLabel messageId={u.messageId} message={messageMap.get(u.messageId)} wholeMessage={false}
                            content={u.selection.kind === 'text' ? u.selection.text : label}
                            ariaLabel={`暂存片段 ${p.selKey(u)}`} onNavigate={p.onNavigateToMessage} status={u.selection.kind === 'text' ? '已选择片段' : '已选择消息部件'} />
                          <button className="workbench-action" onClick={() => p.removeUnitFromDraft(u)} style={{ fontSize: 10, padding: "0 6px", borderRadius: 4, border: "1px solid var(--line-666)", background: "var(--surface-333)", color: "var(--ink-eee)", cursor: "pointer", flex: "0 0 auto" }}>删除片段</button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}

        {(!p.isViewerMode || p.localEditing || p.localReplyEditor) && <div className="desk-staging-actions" style={{ marginTop: 6, display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}>
          <button className="workbench-action" onClick={() => p.commitDraftTo("source")} disabled={p.draftUnits.length === 0} style={{ padding: "2px 8px", borderRadius: 4, border: "1px solid var(--line-666)", background: p.draftUnits.length === 0 ? "var(--surface-333)" : "var(--surface-444)", color: p.draftUnits.length === 0 ? "var(--ink-777)" : "var(--ink-fff)", cursor: p.draftUnits.length === 0 ? "default" : "pointer", fontSize: 12 }}>加入来源集合</button>
          <button className="workbench-action" onClick={() => p.commitDraftTo("target")} disabled={p.draftUnits.length === 0} style={{ padding: "2px 8px", borderRadius: 4, border: "1px solid var(--line-666)", background: p.draftUnits.length === 0 ? "var(--surface-333)" : "var(--surface-444)", color: p.draftUnits.length === 0 ? "var(--ink-777)" : "var(--ink-fff)", cursor: p.draftUnits.length === 0 ? "default" : "pointer", fontSize: 12 }}>加入目标集合</button>
        </div>}
      </div>

      {(!p.isViewerMode || p.localEditing || p.localReplyEditor) && <div className="desk-endpoints" data-empty={p.sourceUnits.length === 0 && p.targetUnits.length === 0} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <div className="desk-section-title"><span className="desk-section-number">02</span>来源 ⟶ 目标<AboutLink href="/about.html#guide-endpoints" className="workbench-help-link" aria-label="来源与目标帮助" title="来源与目标帮助">?</AboutLink></div>
        <div style={{ flex: 1, border: "1px solid var(--line-444)", borderRadius: 6, padding: 8, minWidth: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 600, marginBottom: 4 }}>
            <span>来源集合</span>
            <span style={{ fontSize: 11, opacity: 0.65 }}>{p.sourceUnits.length} 项</span>
          </div>
          {p.sourceUnits.length === 0 ? <div className="desk-empty-hint" style={{ fontSize: 12, opacity: 0.6 }}>暂无。</div> : (
            <ul style={{ listStyle: "none", paddingLeft: 0, margin: 0, maxHeight: 120, overflow: "auto", fontSize: 12 }}>
              {p.sourceUnits.map(u => (
                <li key={p.selKey(u)} style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                  <StagedMessageLabel messageId={u.messageId} message={messageMap.get(u.messageId)} ariaLabel={`来源消息 ${p.selKey(u)}`} wholeMessage={isWholeMessageSelection(u,u.messageId)}
                    content={collectionContent(u)} />
                  <button className="workbench-action" onClick={() => p.removeUnitFrom("source", u)} style={{ fontSize: 10, padding: "0 6px", borderRadius: 4, border: "1px solid var(--line-666)", background: "var(--surface-333)", color: "var(--ink-eee)", cursor: "pointer" }}>删除</button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div style={{ flex: 1, border: "1px solid var(--line-444)", borderRadius: 6, padding: 8, minWidth: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 600, marginBottom: 4 }}>
            <span>目标集合</span>
            <span style={{ fontSize: 11, opacity: 0.65 }}>{p.targetUnits.length} 项</span>
          </div>
          {p.targetUnits.length === 0 ? <div className="desk-empty-hint" style={{ fontSize: 12, opacity: 0.6 }}>暂无。</div> : (
            <ul style={{ listStyle: "none", paddingLeft: 0, margin: 0, maxHeight: 120, overflow: "auto", fontSize: 12 }}>
              {p.targetUnits.map(u => (
                <li key={p.selKey(u)} style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                  <StagedMessageLabel messageId={u.messageId} message={messageMap.get(u.messageId)} ariaLabel={`目标消息 ${p.selKey(u)}`} wholeMessage={isWholeMessageSelection(u,u.messageId)}
                    content={collectionContent(u)} />
                  <button className="workbench-action" onClick={() => p.removeUnitFrom("target", u)} style={{ fontSize: 10, padding: "0 6px", borderRadius: 4, border: "1px solid var(--line-666)", background: "var(--surface-333)", color: "var(--ink-eee)", cursor: "pointer" }}>删除</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>}
      {p.isViewerMode && p.localReplyEditor && <>{p.relationChoices}{p.localReplyEditor(renderLocalComposer)}</>}
      {(!p.isViewerMode || p.localEditing) && p.draftUnits.length > 0 && p.targetUnits.length > 0 && (
        <div style={{ border: "1px solid var(--line-b45309)", borderRadius: 4, padding: "6px 8px", background: "var(--surface-3b2708)", color: "var(--ink-fbbf24)", fontSize: 12 }}>
          候选区和目标集合同时有内容。发送前请将候选区移入目标集合，或清空其中一方。
        </div>
      )}

      {(!p.isViewerMode || p.localEditing) && <>
        {p.relationChoices}
        <ComposerSection>
          {p.hasSecondaryRelationSelector && (() => {
            const opts = p.relationType === "reply"
              ? ["none", "question", "answer"]
              : p.relationType === "tag"
                ? p.tagSecondaryOptions
                : p.relationType === "arrange"
                  ? ["vertical", "horizontal"]
                  : p.relationType === "reference"
                    ? ["none", "evidence", "delegation", "custom"]
                      : p.relationType === "proposal"
                        ? p.proposalSecondaryOptions
                      : p.relationType === "operations"
                        ? ["none", "review"]
                      : p.relationType === "delegation"
                        ? ["create", "fulfill"]
                      : p.correctSecondaryOptions;
            return (
              <SecondaryRelationChoices options={opts} value={p.secondaryRelationType} label={type=>p.relationType==='operations'&&type==='none'?'公告':p.secondaryRelationLabel(type)}
                onChange={type => p.setSecondaryRelationType(previous => p.relationType === 'correct' ? type : (previous === type && type !== 'none') ? 'none' : type)} />
            );
          })()}
          {p.relationType==='operations'&&p.secondaryRelationType==='review'&&<div role="group" aria-label="审核判断" style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap',fontSize:12}}>
            <span>审核判断：</span>{(['pass','reject'] as const).map(verdict=><button key={verdict} type="button" className="workbench-action workbench-choice" aria-pressed={p.subType===verdict} onClick={()=>p.setSubType(verdict)}>{verdict==='pass'?'审核通过':'审核不通过'}</button>)}
            <span>选择一条完整目标消息，理由可留空。</span>
          </div>}
          {p.relationType === 'correct' && p.secondaryRelationType === 'width-adjustment' && <CardWidthEditor
            width={p.correctionWidth ?? 320} onChange={width => p.setCorrectionWidth?.(width)} />}
          {p.relationType === 'correct' && <div style={{ fontSize: 11, color: 'var(--ink-9ca3af)' }}>
            {p.secondaryRelationType === 'width-adjustment' ? '宽度按本人立场优先、公共统计其次显示有效更正，不改变正文。' : '正文按本人立场优先、公共统计其次显示有效更正。选字可基于显示内容，更正始终以原文为准。'}
          </div>}
          {/* SubType selector */}
          {((p.relationType === "tag" && ['recommend','archive','attention','block'].includes(p.secondaryRelationType)) || ['recommend','archive','attention','block'].includes(p.relationType ?? '')) && (
            <div style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12, flexWrap: "wrap" }}>
              <span style={{ opacity: 0.85 }}>标注原因：</span>
              {((p.secondaryRelationType === 'attention' || p.secondaryRelationType === 'block') ? ['YES','NO'] : p.SUB_TYPE_OPTIONS).map(st => (
                <button className="workbench-action" key={st || 'none'} aria-pressed={p.subType === st} onClick={() => {
                  p.setSubType(st);
                }}
                  style={{ padding: "2px 8px", borderRadius: 4, border: "1px solid var(--line-666)", background: p.subType === st ? (p.secondaryRelationType === "recommend" ? "var(--surface-f59e0b-2)" : "var(--surface-64748b)") : "var(--surface-222)", color: p.subType === st ? "var(--ink-fff)" : "var(--ink-rgba-255-255-255-0-7)", cursor: "pointer" }}>
                  {st ? p.subTypeLabel(st) : '无'}
                </button>
              ))}
              {p.subType === 'CUSTOM' && <input type="text" aria-label="自定义标注原因" placeholder="输入自定义原因（最长20字）" maxLength={20}
                value={p.subTypeCustomLabel} onChange={event=>p.setSubTypeCustomLabel(event.target.value)}
                style={{flex:'1 1 160px',minWidth:120,padding:'3px 6px',borderRadius:4,border:'1px solid var(--line-555)',background:'var(--surface-222)',color:'var(--ink-eee)'}}/>}
            </div>
          )}
          {/* Label input */}
          {p.relationType === "reply" && (
          <input
            style={{ width: "100%", padding: 4, borderRadius: 4, border: "1px solid var(--line-555)", background: "var(--surface-1a1a1a)", color: "var(--ink-999)", fontSize: 12 }}
            placeholder="回复标签由附加关系决定"
            value={p.replyAdditionalLabel(p.secondaryRelationType)}
            readOnly
          />
          )}
          {p.relationType === "reference" && p.secondaryRelationType === "custom" && (
          <input
            style={{ width: "100%", padding: 4, borderRadius: 4, border: "1px solid var(--line-555)", background: "var(--surface-222)", color: "var(--ink-eee)", fontSize: 12 }}
            placeholder="输入自定义引用标签"
            value={p.relationLabel}
            onChange={e => p.setRelationLabel(e.target.value)}
          />
          )}
          <div key={p.composerRefreshKey}>
          {!(p.relationType === 'correct' && p.secondaryRelationType === 'width-adjustment') && (() => {
            const isTagWithoutSecondary = p.relationType === "tag" && p.secondaryRelationType === "none";
            const textAreaDisabled =
              p.joinOnlyAction || isTagWithoutSecondary
              || (
                (p.draftHasRelationTarget && p.relationType === "correct")
                || (p.isMergeType && p.hasTargetsAvailable)
                || (p.isGovernanceOrOpsType && p.relationType === "proposal" && (p.secondaryRelationType === '分配收入' || p.secondaryRelationType === '终止结算'))
              );
            const placeholderText = p.relationType==='operations'&&p.secondaryRelationType==='review'?'填写审核理由（可选，作为独立消息发布）':p.joinOnlyAction ? "加入已有容器消息，此处不可输入"
              : isTagWithoutSecondary ? "请先在上方选择推荐或冷藏"
              : textAreaDisabled
              ? (p.draftHasRelationTarget && p.relationType === "correct" ? "关系消息不能作为更正目标，请选择普通文本消息" : p.isTagWithQuickAnnotate ? "已选择附加关系，此处不可输入" : p.isMergeType ? "归并关系为与会者-消息关系，此处不应输入内容" : p.isGovernanceOrOpsType && p.relationType === "proposal"
                ? (p.secondaryRelationType === '分配收入' ? "系统自动生成分配收入提案内容" : p.secondaryRelationType === '终止结算' ? "系统自动生成终止结算提案内容" : "输入提案内容（不能为空，支持 Markdown）")
                : "更正关系目标为关系消息时，此处不应有内容")
              : p.isClassifyType ? "输入分类名称（不能为空）"
              : p.isSummaryType ? "输入总结内容（不能为空）"
              : p.isArrangeType ? "可选：输入文本消息加入排列框架"
              : p.isGovernanceOrOpsType ? (p.relationType === "proposal"
                ? (p.secondaryRelationType === '分配收入' ? "系统自动生成分配提案内容" : p.secondaryRelationType === '终止结算' ? "系统自动生成终止结算提案内容" : "输入提案内容（不能为空，支持 Markdown）")
                : "输入运营公告内容（不能为空，支持 Markdown）")
              : "输入一条新文本消息（支持自由换行）";
            return (
              <ComposerTextInput placeholder={placeholderText} content={p.joinOnlyAction ? '' : p.newMessageContent}
                readOnly={textAreaDisabled} onContentChange={p.setNewMessageContent} />
            );
          })()}
          {renderSendControls(p.localEditing ? {
            enabled: p.singleButtonEnabled, onSend: p.handleQuickSendAndRelateFromDraftTargets,
            hint: p.localMeetingTitle ? '以当前署名发言。同步状态见“会议交换”。' : '以当前发言人记录到本机，无需登录。',
            feedback: (p.sendError || p.sendValidationLabel) ? <div role="alert">{p.sendError || p.sendValidationLabel}</div> : undefined,
          } : undefined)}
          {p.mailInvitation}
          </div>
        </ComposerSection>
      </>}

      {!(p.isViewerMode && p.localReplyEditor) && renderMessageConnections()}

      {!p.isViewerMode && <>
      {/* Stance History */}
      <div className="workbench-record-section" style={{ border: "1px solid var(--line-444)", borderRadius: 6, padding: 8, marginTop: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontWeight: 600 }}>📋 站队 · 立场 · 表态</div>
          <button className="workbench-action" aria-expanded={p.showStanceHistory} onClick={() => p.setShowStanceHistory(!p.showStanceHistory)}
            style={{ padding: "2px 8px", borderRadius: 4, border: "1px solid var(--line-666)", background: p.showStanceHistory ? "var(--surface-0b84ff)" : "var(--surface-333)", color: "var(--ink-fff)", cursor: "pointer", fontSize: 12 }}>
            {p.showStanceHistory ? '收起' : '展开'}
          </button>
        </div>
        {p.showStanceHistory && p.user && (
          <div style={{ marginTop: 8 }}><DeferredWorkbench label="表态历史"><StanceHistoryPanel userId={p.user.id} scopeMessageId={p.scopeMessageId} /></DeferredWorkbench></div>
        )}
      </div>

      {/* Audit Log */}
      <div className="workbench-record-section" style={{ border: "1px solid var(--line-444)", borderRadius: 6, padding: 8, marginTop: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontWeight: 600 }}>📋 审计日志</div>
          <button className="workbench-action" aria-expanded={p.showAuditLog} onClick={() => p.setShowAuditLog(!p.showAuditLog)}
            style={{ padding: "2px 8px", borderRadius: 4, border: "1px solid var(--line-666)", background: p.showAuditLog ? "var(--surface-0b84ff)" : "var(--surface-333)", color: "var(--ink-fff)", cursor: "pointer", fontSize: 12 }}>
            {p.showAuditLog ? '收起' : '展开'}
          </button>
        </div>
        {p.showAuditLog && (
          <div style={{ marginTop: 8 }}><DeferredWorkbench label="执行历史"><AuditLogView scopeMessageId={p.scopeMessageId} /></DeferredWorkbench></div>
        )}
      </div>

      {/* Revenue */}
      <div className="workbench-record-section" style={{ border: "1px solid var(--line-444)", borderRadius: 6, padding: 8, marginTop: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontWeight: 600 }}>💰 收入</div>
          <button className="workbench-action" aria-expanded={p.showRevenue} onClick={() => p.setShowRevenue(!p.showRevenue)}
            style={{ padding: "2px 8px", borderRadius: 4, border: "1px solid var(--line-666)", background: p.showRevenue ? "var(--surface-0b84ff)" : "var(--surface-333)", color: "var(--ink-fff)", cursor: "pointer", fontSize: 12 }}>
            {p.showRevenue ? '收起' : '展开'}
          </button>
        </div>
        {p.showRevenue && (
          <div style={{ marginTop: 8 }}><DeferredWorkbench label="收入记录"><RevenuePanel /></DeferredWorkbench></div>
        )}
      </div>

      <OperationLogView />
      </>}

    </div>
    </WorkbenchScrollViewport>
    </>
  );
}
