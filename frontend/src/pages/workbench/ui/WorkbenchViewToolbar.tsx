import { lazy, Suspense, useEffect, useId, useRef, useState, type ComponentProps, type Dispatch, type MutableRefObject, type ReactNode, type RefObject, type SetStateAction } from 'react';
import DeferredWorkbench from '../../../components/DeferredWorkbench';
import { PerspectiveBanner, PerspectiveSwitch, type PerspectiveControls } from './PerspectiveSwitch';
import HistoryArrowIcon from '../../../components/HistoryArrowIcon';
import MessageJumpControl from '../../../components/MessageJumpControl';
import {useThemeSettings} from '../../../theme/theme';
import HomeFilterPanel from '../../../components/HomeFilterPanel';
import type MessageFilterPanel from '../../../components/MessageFilterPanel';
import { Z_INDEX } from '../../../constants/zIndex';
import type { Relation } from '../../../types';
import type { DemoMessage, UnitSelection } from '../../../utils/modelBridge';
import { resolveNavigationTargetId } from '../model/navigation';
import type { ExportData } from '../../../api/client';
import { copyDiscussionView, type DiscussionView } from '../../../utils/discussionView';
import { dialogStyles } from '../../../components/dialogStyles';
import { isNativeZhihuView } from '../../../utils/nativeZhihuView';
import { useToolbarPopover } from '../../../hooks/useToolbarPopover';
import { getSelectedWholeMessageIds } from '../actions/targetResolution';
import type { DiscussionTerrainMode } from '../../../components/graph/DiscussionTerrainLayer';
const ExportModal = lazy(() => import('../../../components/ExportModal'));
const CleanFilterPanel = lazy(() => import('../../../components/CleanFilterPanel'));
type ViewMode = 'list' | 'graph';
interface ViewNavigation {
  viewMode: ViewMode; setViewMode: Dispatch<SetStateAction<ViewMode>>;
  leftPanelRef: RefObject<HTMLDivElement>;
  viewModeScrollRef: MutableRefObject<Record<ViewMode, { top: number; left: number } | null>>;
  draftUnits: UnitSelection[]; targetUnits: UnitSelection[]; traceCount: number;
  currentClassifyRelMsgId: string | null; messages: DemoMessage[]; relations: Relation[];
  findContainingClassification: (messageId: string) => string | null;
  exitClassification: (options?: { restoreSnapshot?: boolean }) => void;
  enterClassification: (messageId: string) => void;
  scheduleViewNavigation: (messageId: string) => void;
}
interface ComparisonControls {
  singleSideReview?: boolean; comparisonMode: boolean; comparisonReviewed: boolean; comparisonTargetId: string | null;
  setComparisonTargetId: Dispatch<SetStateAction<string | null>>;
  onStartComparison: () => void;
}
interface Props {
  onJump: (id: string) => void;
  scopeHeader?: ReactNode;
  perspective?: PerspectiveControls;
  discussionStatus?: ReactNode;
  meetingExchange?: ReactNode;
  top: number; scopeMessageId: string; exportTitle: string; showAlert: (message: string) => void;
  exportData?: ExportData | null; exportUsername?: string | null;
  onLocalExport?: (view: NonNullable<ExportData['view']>) => void;
  discussion?: { value: DiscussionView; onChange: (value: DiscussionView) => void; error: string | null; retry: () => void };
  terrain?: {
    mode: DiscussionTerrainMode; interval: 'auto' | 1;
    onMode: (mode: DiscussionTerrainMode) => void; onInterval: (interval: 'auto' | 1) => void; onReplay: () => void;
  };
  home: ComponentProps<typeof HomeFilterPanel>; clean: ComponentProps<typeof CleanFilterPanel>; filter: ComponentProps<typeof MessageFilterPanel>;
  view: ViewNavigation; comparison: ComparisonControls;
  multiSelect?: { active: boolean; toggle: () => void; notice: string };
  correctionFilterTargetId: string | null; onLeaderboard: () => void;
  history?: { canGoBack: boolean; canGoForward: boolean; back: () => void; forward: () => void };
}
function ActionGroup({ label, children }: { label: string; children: ReactNode }) {
  return <div className="workbench-view-action-group" role="group" aria-label={label}>
    {children}
  </div>;
}
function LayoutSettings({ value, onChange, terrain }: NonNullable<Props['discussion']> & Pick<Props, 'terrain'>) {
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), id = useId();
  const popover = useToolbarPopover(open);
  const close = () => { setOpen(false); trigger.current?.focus({ preventScroll: true }); };
  useEffect(() => {
    if (!open) return;
    container.current?.querySelector<HTMLInputElement>('input:checked')?.focus({ preventScroll: true });
    // A native label blurs the previous control before focusing its own radio.
    // Close only when the next focus or pointer is actually outside.
    const outside = (event: Event) => { if (!container.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open]);
  return <div ref={container} style={{ position: 'relative', flexShrink: 0 }}>
    <button ref={trigger} type="button" className="workbench-view-toggle" aria-haspopup="dialog" aria-expanded={open}
      aria-controls={open ? id : undefined} onClick={() => setOpen(current => !current)}>布局设置</button>
    {open && <div ref={popover} id={id} role="dialog" aria-label="布局设置" onKeyDown={event => event.stopPropagation()}
      style={{ ...dialogStyles.panel, position: 'absolute', top: '100%', right: 0, marginTop: 4, width: 224, maxWidth: 'calc(100vw - 32px)', padding: 12, zIndex: 100, fontSize: 12 }}>
      <div role="radiogroup" aria-label="消息图布局" style={{ display: 'grid' }}>
        {(['discussion', 'graph'] as const).map(mode => <label key={mode} style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 40, cursor: 'pointer' }}>
          <input type="radio" name={id} value={mode} checked={value.mode === mode}
            onChange={() => onChange({ ...value, mode })} />
          {mode === 'discussion' ? '讨论布局（默认）' : '原关系图排布'}
        </label>)}
      </div>
      {terrain && <fieldset style={{ margin: '14px 0 0', padding: '8px 0 0', border: 0, borderTop: '1px solid var(--border-default)' }}>
        <legend>讨论脉络</legend>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>脉络显示
          <select aria-label="脉络显示" value={terrain.mode} onChange={event => terrain.onMode(event.target.value as DiscussionTerrainMode)}>
            <option value="share">同级占比＋路径</option>
            <option value="height">高度值</option><option value="depth">立体卡片</option>
            <option value="inward">周边光点汇聚</option><option value="outward">周边光点散发</option>
            <option value="contour">等高线</option><option value="off">原图</option>
          </select>
        </label>
        {terrain.mode === 'contour' && <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>等高距
          <select aria-label="等高距" value={terrain.interval} onChange={event => terrain.onInterval(event.target.value === '1' ? 1 : 'auto')}>
            <option value="auto">自动</option><option value="1">每条一线（密集时抽稀）</option>
          </select>
        </label>}
        {(terrain.mode === 'inward' || terrain.mode === 'outward') && <button type="button" style={{ marginTop: 8 }} onClick={() => { terrain.onReplay(); close(); }}>重播光点</button>}
        {terrain.mode !== 'off' && <p style={{ margin: '8px 0 0' }}>
          {terrain.mode === 'share' ? '条数含本条，占比按当前图中已加载的同级分支计算。点消息卡可查看阅读路径。' : terrain.mode === 'inward' || terrain.mode === 'outward'
            ? '光点每轮在卡片边缘换一个位置。小、中、大光点分别代表 1、10、100 条后续消息。'
            : '高度为当前已加载分支的消息数，含本条。'}
        </p>}
      </fieldset>}
      <button type="button" className="workbench-popover-close" aria-label="关闭布局设置" onClick={close} style={{ marginTop: 12 }}>关闭</button>
    </div>}
  </div>;
}
export default function WorkbenchViewToolbar({ top, scopeHeader, perspective, discussionStatus, meetingExchange, scopeMessageId, exportTitle, exportData, exportUsername, onLocalExport, discussion, terrain, home, clean, filter, view, comparison, correctionFilterTargetId, onLeaderboard, history, onJump, multiSelect }: Props) {
  const {layout}=useThemeSettings();
  const [exportOpen, setExportOpen] = useState(false);
  const nativeZhihuExport = isNativeZhihuView(exportData);
  const { viewMode, setViewMode, leftPanelRef, viewModeScrollRef, draftUnits, targetUnits, traceCount, currentClassifyRelMsgId, messages, relations, findContainingClassification, exitClassification, enterClassification, scheduleViewNavigation } = view;
  const { singleSideReview, comparisonMode, comparisonReviewed, comparisonTargetId, setComparisonTargetId, onStartComparison } = comparison;
  const showViewToggle = !singleSideReview && !comparisonMode && !comparisonReviewed && correctionFilterTargetId === null;
  const showLayoutSettings = viewMode === 'graph' && !!discussion;
  const exportView: NonNullable<ExportData['view']> = {
    username: exportUsername !== undefined ? exportUsername : exportData?.viewerUsername ?? null, mode: viewMode,
    messageFilter: { ...filter.settings }, homeFilter: home.mode,
    cleanFilters: clean.filters.map(rule => ({ ...rule })), classificationId: currentClassifyRelMsgId,
    ...(discussion ? { discussion: copyDiscussionView(discussion.value) } : {}),
  };
  return (
    <div data-workbench-view-toolbar="true" style={{ flex: "0 0 auto", borderBottom: "1px solid var(--line-333)", background: "var(--surface-141414)", position: "sticky", top, zIndex: Z_INDEX.header - 1 }}>
      <div className="workbench-view-bar">
        <strong className="workbench-view-heading">{viewMode === "list" ? "消息列表" : "消息图"}</strong>
        {multiSelect && <button type="button" className="workbench-jump-button workbench-multiselect-toggle"
          aria-pressed={multiSelect.active} onClick={multiSelect.toggle}
          title={viewMode === 'graph' ? '在画布空白处拖动，框选多条消息' : '勾选消息，按住 Shift 点选可连续选择'}>
          {viewMode === 'graph' ? '框选' : '多选'}
        </button>}
        {perspective && <PerspectiveSwitch {...perspective} />}
        <div className="workbench-view-actions">
          {(showViewToggle || history || layout.messageJump === 'view') && <ActionGroup label="浏览">
            {showViewToggle && <button onClick={() => {
              if (leftPanelRef.current) {
                viewModeScrollRef.current[viewMode] = { top: leftPanelRef.current.scrollTop, left: leftPanelRef.current.scrollLeft };
              }
              const nextViewMode = viewMode === "list" ? "graph" : "list";
              const restoreTraceViewport = traceCount > 0 && viewModeScrollRef.current[nextViewMode] !== null;
              const navigationUnits = draftUnits.length > 0 ? draftUnits : targetUnits;
              const comparisonId = navigationUnits.length === 1 ? navigationUnits[0].messageId : comparisonTargetId;
              if (comparisonMode && nextViewMode === 'list') {
                setComparisonTargetId(null);
              }
              setViewMode(nextViewMode);
              const selectedMessageIds = new Set(navigationUnits.map(unit => unit.messageId));
              const selectedMessageId = selectedMessageIds.size === 1
                ? selectedMessageIds.values().next().value ?? null
                : null;
              if (nextViewMode === 'graph' && selectedMessageId && traceCount === 0) {
                const containingClassifyId = findContainingClassification(selectedMessageId);
                if (containingClassifyId && containingClassifyId !== currentClassifyRelMsgId) {
                  if (currentClassifyRelMsgId) exitClassification({ restoreSnapshot: false });
                  enterClassification(containingClassifyId);
                }
              }
              const scrollTargetId = comparisonMode
                ? comparisonId
                : selectedMessageId;
              // A trace's saved viewport takes priority over its staged selection.
              // Delayed selection navigation would cancel an unfinished restore.
              if (scrollTargetId && !restoreTraceViewport) {
                const scrollTargetMessage = messages.find(message => message.id === scrollTargetId);
                const scrollTargetRelation = relations.find(relation => relation.id === scrollTargetId);
                const isCorrectionTarget = scrollTargetMessage?.relationType?.toUpperCase() === 'CORRECT'
                  || scrollTargetRelation?.relationType?.toUpperCase() === 'CORRECT';
                const navigationTargetId = isCorrectionTarget
                  ? scrollTargetId
                  : resolveNavigationTargetId(scrollTargetId, messages, relations);
                scheduleViewNavigation(navigationTargetId);
              }
            }} data-shortcut-view-toggle="true" className="workbench-view-toggle">
              <span key={viewMode} className="workbench-view-toggle-content">
                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  {viewMode === 'list' ? <>
                    <path d="m7.5 6 9 0M7 8l4 9m6-9-4 9" />
                    <circle cx="6" cy="5" r="2.5" /><circle cx="18" cy="5" r="2.5" /><circle cx="12" cy="19" r="2.5" />
                  </> : <>
                    <rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M3 10h18M9 10v10m6-10v10" />
                  </>}
                </svg>
                {viewMode === "list" ? "切换为消息图" : "切换为消息表"}
              </span>
            </button>}
            {history && <div role="group" aria-label="浏览历史" className="workbench-view-history">
              {(['back','forward'] as const).map(direction => {
                const enabled = direction === 'back' ? history.canGoBack : history.canGoForward;
                return <button key={direction} type="button" disabled={!enabled} onClick={history[direction]}
                  className="workbench-history-button" aria-label={direction === 'back' ? '返回' : '前进'}
                  title={direction === 'back' ? '返回上一个浏览位置' : '前进到下一个浏览位置'}
                >
                  <HistoryArrowIcon direction={direction}/>
                </button>;
              })}
            </div>}
            {layout.messageJump === 'view' && <MessageJumpControl knownIds={new Set(messages.map(message => message.id))} onJump={onJump} />}
          </ActionGroup>}
          {(discussionStatus || showLayoutSettings) && <ActionGroup label="讨论">
            {discussionStatus}
            {showLayoutSettings && <LayoutSettings {...discussion} terrain={terrain} />}
          </ActionGroup>}
          <ActionGroup label="筛选与对比">
            {!comparisonMode && !comparisonReviewed && <button className="workbench-toolbar-action"
              onClick={onStartComparison}
              style={{ padding: "2px 8px", borderRadius: 4, border: "1px solid var(--line-666)", background: "var(--surface-333)", color: "var(--ink-fff)", fontSize: 12, cursor: "pointer" }}
              title="查看赞同/反对生效后的不同显示效果"
            >
              对比
            </button>}
            <DeferredWorkbench label="过滤选项" blocksDrawing><CleanFilterPanel {...clean} /></DeferredWorkbench>
          </ActionGroup>
          <ActionGroup label="工具">
            <HomeFilterPanel {...home} />
            <button
              className="workbench-leaderboard-button"
              onClick={onLeaderboard}
              style={{ padding: "2px 8px", borderRadius: 4, border: "1px solid var(--line-d97706)", background: "var(--surface-3f2a06)", color: "var(--ink-fbbf24)", fontSize: 12, cursor: "pointer" }}
              title="查看人榜与消息榜"
            >
              排行榜
            </button>
            <button className="workbench-toolbar-action" onClick={() => onLocalExport && !nativeZhihuExport ? onLocalExport(exportView) : setExportOpen(true)} style={{ padding: "2px 8px", borderRadius: 4, border: "1px solid var(--line-666)", background: "var(--surface-333)", color: "var(--ink-fff)", fontSize: 12, cursor: "pointer", fontWeight: 400 }}>
              {onLocalExport || nativeZhihuExport ? '下载阅览文件' : '导出'}
            </button>
            {meetingExchange}
          </ActionGroup>
        </div>
      </div>
      {perspective && <PerspectiveBanner {...perspective} />}
      {multiSelect?.active && <div className="workbench-selection-status" role="status">
        <span>{viewMode === 'graph' ? '从空白处拖动框选，可连续追加。' : '勾选消息，按住 Shift 点选末条可连续选择。'}</span>
        <span>已选 {getSelectedWholeMessageIds({ draftUnits }).length} 条消息</span>
        {multiSelect.notice && <span>{multiSelect.notice}</span>}
      </div>}
      {discussion?.error && <div role="alert" style={{ padding: '4px 8px', color: 'var(--ink-f87171)', fontSize: 12 }}>
        {discussion.error} <button type="button" onClick={discussion.retry}>重试保存布局</button>
      </div>}
      {scopeHeader}
      {exportOpen && <Suspense fallback={<div role="status">正在打开导出…</div>}><ExportModal onClose={() => setExportOpen(false)} scopeMessageId={scopeMessageId}
        filename={nativeZhihuExport ? '知乎阅览.json' : `${exportTitle}.json`} source={exportData} view={exportView} /></Suspense>}
    </div>

  );
}
