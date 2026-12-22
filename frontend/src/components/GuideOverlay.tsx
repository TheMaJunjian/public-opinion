import { translate } from '../i18n/messages';
import { useTranslation } from '../i18n/useTranslation';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import PromptModal from './PromptModal';
import { Z_INDEX } from '../constants/zIndex';

interface GuideTargetDetail {
  messageId: string;
  title?: string;
}

type BubblePlacement = 'right' | 'left' | 'top' | 'bottom';
type BubblePosition = {
  top: number;
  left: number;
  height: number;
  placement: BubblePlacement;
  tailOffset: number;
  tailVisible: boolean;
  diagonalTail?: { path: string; outlinePath: string };
};
type GuideStage = 'message-compose' | 'message-contribution' | 'message-consumption' | 'message-send' | 'message' | 'staging' | 'stance' | 'contribution' | 'consumption' | 'send' | 'settlement-view' | 'settle' | 'settlement-confirm' | 'settlement-confirm-action' | 'settlement-history' | 'points-entry' | 'points-record';
type TailSegment = [{ x: number; y: number }, { x: number; y: number }];
type GuideMaskRect = { top: number; left: number; width: number; height: number };
type GuideCopy = { title: string; operation: string; prompt: string; description: string; reminder: string };
const GUIDE_COPY: Record<GuideStage, GuideCopy> = {
  'message-compose': { get title() { return translate('输入文本消息内容'); }, get operation() { return translate('在输入框中输入消息内容'); }, get prompt() { return translate('输入你认为正确的内容。'); }, get description() { return translate('正确的内容会获得收益，错误的内容会付出代价。'); }, get reminder() { return translate('提醒：输入消息内容后点击下一步进入文本消息贡献点调整。'); } },
  'message-contribution': { get title() { return translate('调整文本消息贡献点'); }, get operation() { return translate('调整文本消息贡献点押注'); }, get prompt() { return translate('文本消息的贡献点押注数值会影响本次发送消耗。'); }, get description() { return translate('调整发送这条文本消息消耗的贡献点，确认发送时的贡献点押注数值，不能低于最低限制。'); }, get reminder() { return translate('提醒：点击下一步查看文本消息贡献点消耗。'); } },
  'message-consumption': { get title() { return translate('查看文本消息消耗'); }, get operation() { return translate('查看文本消息消耗并点击下一步'); }, get prompt() { return translate('确认发送后的总消耗和预计剩余贡献点。'); }, get description() { return translate('查看这条文本消息发送将消耗的贡献点，以及发送后的预计剩余点数。查看完成后点击下一步。'); }, get reminder() { return translate('提醒：点击下一步进入文本消息发送。'); } },
  'message-send': { get title() { return translate('发送文本消息'); }, get operation() { return translate('点击发送按钮'); }, get prompt() { return translate('点击发送，创建文本消息。'); }, get description() { return translate('发送按钮可以点击时，世界已经准备好聆听你的声音。'); }, get reminder() { return translate('提醒：点击发送按钮，继续下一步。'); } },
  message: { get title() { return translate('选择目标消息'); }, get operation() { return translate('单击选择消息'); }, get prompt() { return translate('单击选中，再次单击取消选中；双击空白区域可取消所有选中。'); }, get description() { return translate('目标消息已定位，请单击它加入选择暂存区。'); }, get reminder() { return translate('提醒：选中后继续下一步。'); } },
  staging: { get title() { return translate('消息已加入选择暂存区'); }, get operation() { return translate('请查看右侧选择暂存区'); }, get prompt() { return translate('消息已加入选择暂存区，请查看其中的消息和状态。'); }, get description() { return translate('消息已经加入选择暂存区，当目标集合为空时，选择暂存区中存在的消息被视为已加入目标集合。'); }, get reminder() { return translate('提醒：查看完成后点击下一步继续。'); } },
  stance: { get title() { return translate('选择站队关系'); }, get operation() { return translate('请选择赞同或反对'); }, get prompt() { return translate('对正确的消息内容，选择赞同。'); }, get description() { return translate('赞同你赞同的，反对你反对的。'); }, get reminder() { return translate('提醒：选择关系类型后继续下一步。'); } },
  contribution: { get title() { return translate('发送前修改贡献点'); }, get operation() { return translate('发送前调整贡献点押注数值'); }, get prompt() { return translate('贡献点数值会影响发送时的消耗，发送前可以按需要修改。'); }, get description() { return translate('发送前可以修改这次操作使用的贡献点。'); }, get reminder() { return translate('提醒：完成发送前押注贡献点调整后，点击下一步继续。'); } },
  consumption: { get title() { return translate('查看贡献点消耗'); }, get operation() { return translate('查看发送按钮左侧的贡献点消耗信息'); }, get prompt() { return translate('总计显示本次操作的贡献点消耗，剩余显示发送后预计保留的贡献点。'); }, get description() { return translate('查看本次发送将消耗的贡献点，以及发送后预计剩余的贡献点。'); }, get reminder() { return translate('提醒：查看贡献点消耗后，点击下一步继续。'); } },
  send: { get title() { return translate('发送站队关系消息'); }, get operation() { return translate('点击发送按钮'); }, get prompt() { return translate('点击发送按钮后，系统会提交这条站队关系消息。'); }, get description() { return translate('贡献点设置和消耗确认完成后，点击发送按钮提交站队关系消息。'); }, get reminder() { return translate('提醒：点击发送按钮进入下一步。'); } },
  'settlement-view': { get title() { return translate('进入结算'); }, get operation() { return translate('点击消息卡片上的结算入口'); }, get prompt() { return translate('结算入口用于打开当前消息的结算面板。'); }, get description() { return translate('发送成功后，点击消息卡片上的结算入口查看结算面板。'); }, get reminder() { return translate('提醒：点击结算入口进入下一步。'); } },
  settle: { get title() { return translate('点击结算'); }, get operation() { return translate('点击结算按钮'); }, get prompt() { return translate('结算按钮会打开确认弹窗，请继续查看弹窗内容。'); }, get description() { return translate('结算面板已打开，点击结算按钮查看结算确认提示。'); }, get reminder() { return translate('提醒：点击结算按钮查看确认提示。'); } },
  'settlement-confirm': { get title() { return translate('查看结算确认提示'); }, get operation() { return translate('查看确认弹窗中的提示信息，然后点击引导窗口中的下一步'); }, get prompt() { return translate('确认弹窗会展示本轮结算结果、收益池和当前与会者贡献点变化；查看完成后点击下一步。'); }, get description() { return translate('请查看结算确认弹窗中的结算结果和贡献点提示，查看完成后点击引导窗口中的下一步。'); }, get reminder() { return translate('提醒：查看提示信息后点击下一步。'); } },
  'settlement-confirm-action': { get title() { return translate('确认结算'); }, get operation() { return translate('点击确认结算按钮'); }, get prompt() { return translate('确认弹窗中的信息已查看，点击确认结算后等待结算完成。'); }, get description() { return translate('确认弹窗提示信息已查看，请点击确认结算按钮。'); }, get reminder() { return translate('提醒：点击确认结算后，等待结算完成。'); } },
  'settlement-history': { get title() { return translate('查看结算历史'); }, get operation() { return translate('双击对应历史结算记录展开详细信息'); }, get prompt() { return translate('双击对应的历史结算记录，可以展开查看本轮详细结算信息。'); }, get description() { return translate('结算已完成，请双击对应的历史结算记录展开详细信息，然后点击下一步查看贡献点变化。'); }, get reminder() { return translate('提醒：双击记录查看详情，然后点击下一步。'); } },
  'points-entry': { get title() { return translate('打开贡献点记录'); }, get operation() { return translate('点击右上角贡献点入口'); }, get prompt() { return translate('点击右上角贡献点入口，打开贡献点记录面板。'); }, get description() { return translate('请点击右上角的贡献点入口，查看自己的贡献点记录。'); }, get reminder() { return translate('提醒：点击贡献点入口进入下一步。'); } },
  'points-record': { get title() { return translate('查看贡献点变化'); }, get operation() { return translate('查看展开面板中的对应记录'); }, get prompt() { return translate('在展开的贡献点记录面板中，查看本轮结算对应的贡献点变化。'); }, get description() { return translate('请查看对应记录，确认本轮结算后自己的贡献点变化情况。'); }, get reminder() { return translate('提醒：查看对应记录后，点击完成。'); } },
};
const BUBBLE_MAX_WIDTH = 460;
function getPointsRecordTarget(roundId: string | null, resultMessageId: string | null) {
  const panel = document.querySelector<HTMLElement>('[data-guide-points-panel="true"]');
  if (!panel) return null;
  const selector = resultMessageId
    ? `[data-guide-points-message~="${CSS.escape(resultMessageId)}"]`
    : `[data-guide-points-record="${CSS.escape(roundId ?? '')}"]`;
  return panel.querySelector<HTMLElement>(selector) ?? panel;
}

function getBubblePosition(rect: DOMRect, height = 340): BubblePosition {
  const width = Math.min(BUBBLE_MAX_WIDTH, window.innerWidth - 32);
  const gap = 24;
  const margin = 16;
  const tailLength = 31;
  const tailHalfWidth = 12;
  const tailLandingHalfWidth = 16;
  const tailCornerInset = 52;
  const tailLandingOverlap = 1;
  const boundaryRatios = [0.12, 0.24, 0.36, 0.5, 0.64, 0.76, 0.88];
  const candidates: Array<{ left: number; top: number; placement: BubblePlacement; tailOffset: number; targetPoint: { x: number; y: number }; tail: { left: number; top: number; right: number; bottom: number } }> = [];
  for (const ratio of boundaryRatios) {
    const y = rect.top + rect.height * ratio;
    const x = rect.left + rect.width * ratio;
    candidates.push(
      { left: rect.right + gap, top: y - height / 2, placement: 'right', tailOffset: 0, targetPoint: { x: rect.right, y }, tail: { left: rect.right + gap - tailLength, top: y - tailHalfWidth, right: rect.right + gap, bottom: y + tailHalfWidth } },
      { left: rect.left - width - gap, top: y - height / 2, placement: 'left', tailOffset: 0, targetPoint: { x: rect.left, y }, tail: { left: rect.left - gap, top: y - tailHalfWidth, right: rect.left - gap + tailLength, bottom: y + tailHalfWidth } },
      { left: x - width / 2, top: rect.top - height - gap, placement: 'top', tailOffset: 0, targetPoint: { x, y: rect.top }, tail: { left: x - tailHalfWidth, top: rect.top - gap, right: x + tailHalfWidth, bottom: rect.top - gap + tailLength } },
      { left: x - width / 2, top: rect.bottom + gap, placement: 'bottom', tailOffset: 0, targetPoint: { x, y: rect.bottom }, tail: { left: x - tailHalfWidth, top: rect.bottom + gap - tailLength, right: x + tailHalfWidth, bottom: rect.bottom + gap } },
    );
  }
  const makeTailSegments = (candidate: typeof candidates[number]): TailSegment[] => {
    const isHorizontal = candidate.placement === 'top' || candidate.placement === 'bottom';
    const attachesAtPositiveSide = candidate.targetPoint.x >= rect.left + rect.width / 2;
    const anchorX = isHorizontal ? (attachesAtPositiveSide ? candidate.left + width - tailCornerInset : candidate.left + tailCornerInset) : (candidate.placement === 'right' ? candidate.left : candidate.left + width);
    const anchorY = isHorizontal ? (candidate.placement === 'bottom' ? candidate.top : candidate.top + height) : (candidate.targetPoint.y >= rect.top + rect.height / 2 ? candidate.top + height - tailCornerInset : candidate.top + tailCornerInset);
    const inward = candidate.placement === 'right' ? { x: 1, y: 0 }
      : candidate.placement === 'left' ? { x: -1, y: 0 }
        : candidate.placement === 'bottom' ? { x: 0, y: 1 }
          : { x: 0, y: -1 };
    const landing = { x: anchorX + inward.x * tailLandingOverlap, y: anchorY + inward.y * tailLandingOverlap };
    const first = isHorizontal ? { x: landing.x - tailLandingHalfWidth, y: landing.y } : { x: landing.x, y: landing.y - tailLandingHalfWidth };
    const second = isHorizontal ? { x: landing.x + tailLandingHalfWidth, y: landing.y } : { x: landing.x, y: landing.y + tailLandingHalfWidth };
    const outward = candidate.placement === 'right' ? { x: 1, y: 0 }
      : candidate.placement === 'left' ? { x: -1, y: 0 }
        : candidate.placement === 'bottom' ? { x: 0, y: 1 }
          : { x: 0, y: -1 };
    const start = { x: candidate.targetPoint.x + outward.x * 0.5, y: candidate.targetPoint.y + outward.y * 0.5 };
    return [[start, first], [start, second]];
  };
  const selected = candidates.find(candidate => {
    const bubble = { left: candidate.left, top: candidate.top, right: candidate.left + width, bottom: candidate.top + height };
    const inViewport = bubble.left >= margin && bubble.top >= margin && bubble.right <= window.innerWidth - margin && bubble.bottom <= window.innerHeight - margin;
    return inViewport;
  }) ?? candidates[3];
  const diagonalTailVisible = true;
  const left = Math.max(margin, Math.min(selected.left, window.innerWidth - width - margin));
  const top = Math.max(margin, Math.min(selected.top, window.innerHeight - height - margin));
  const positionedSelected = { ...selected, left, top };
  const diagonalTail = makeTailSegments(positionedSelected);
  const targetPoint = selected.placement === 'right' || selected.placement === 'left'
    ? selected.tail.top + tailHalfWidth
    : selected.tail.left + tailHalfWidth;
  return {
    left,
    top,
    height,
    placement: selected.placement,
    tailVisible: false,
    tailOffset: selected.placement === 'right' || selected.placement === 'left'
      ? Math.max(12, Math.min(height - 12, targetPoint - top))
      : Math.max(12, Math.min(width - 12, targetPoint - left)),
    diagonalTail: diagonalTailVisible ? {
      path: `M ${diagonalTail[0][0].x} ${diagonalTail[0][0].y} L ${diagonalTail[0][1].x} ${diagonalTail[0][1].y} L ${diagonalTail[1][1].x} ${diagonalTail[1][1].y} Z`,
      outlinePath: `M ${diagonalTail[0][0].x} ${diagonalTail[0][0].y} L ${diagonalTail[0][1].x} ${diagonalTail[0][1].y} M ${diagonalTail[0][0].x} ${diagonalTail[0][0].y} L ${diagonalTail[1][1].x} ${diagonalTail[1][1].y}`,
    } : undefined,
  };
}

export default function GuideOverlay({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslation();
  const [target, setTarget] = useState<GuideTargetDetail | null>(null);
  const targetRef = useRef<GuideTargetDetail | null>(null);
  const highlightedElementRef = useRef<HTMLElement | null>(null);
  const [completed, setCompleted] = useState(false);
  const [guideStage, setGuideStage] = useState<GuideStage>('message');
  const guideStageRef = useRef<GuideStage>('message');
  const settlementRoundIdRef = useRef<string | null>(null);
  const settlementResultIdRef = useRef<string | null>(null);
  guideStageRef.current = guideStage;
  const [guideMaskRect, setGuideMaskRect] = useState<GuideMaskRect | null>(null);
  const [bubblePosition, setBubblePosition] = useState<BubblePosition | null>(null);
  const [messageDraftReady, setMessageDraftReady] = useState(false);
  const [invalidAction, setInvalidAction] = useState<{ left: number; top: number } | null>(null);
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const invalidActionTimerRef = useRef<number | null>(null);
  const lastInvalidActionAtRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    setCompleted(false);
    settlementRoundIdRef.current = null;
    settlementResultIdRef.current = null;
    setGuideStage('message-compose');
    const onGuideTextMessageSent = (event: Event) => {
      if (guideStageRef.current !== 'message-send') return;
      const detail = (event as CustomEvent<GuideTargetDetail>).detail;
      if (!detail?.messageId) return;
      setGuideStage('message');
      window.dispatchEvent(new CustomEvent('guide-target-ready', { detail }));
    };
    const onSelectionComplete = () => {
      setGuideStage('staging');
      window.dispatchEvent(new Event('guide-clear-visuals'));
    };
    const onStanceSelected = () => {
      setGuideStage('contribution');
      window.dispatchEvent(new Event('guide-clear-visuals'));
    };
    const onGuideSendSelected = () => {
      if (guideStageRef.current !== 'send') return;
      setGuideStage('settlement-view');
      window.dispatchEvent(new Event('guide-clear-visuals'));
    };
    const onGuideSettlementOpened = () => {
      if (guideStageRef.current !== 'settlement-view') return;
      setGuideStage('settle');
      window.dispatchEvent(new Event('guide-clear-visuals'));
    };
    const onGuideSettleSelected = () => {
      if (guideStageRef.current !== 'settle') return;
      setGuideStage('settlement-confirm');
      window.dispatchEvent(new Event('guide-clear-visuals'));
    };
    const onGuideSettlementConfirmed = (event: Event) => {
      if (guideStageRef.current !== 'settlement-confirm-action') return;
      const detail = (event as CustomEvent<{ roundId?: string; resultMessageId?: string }>).detail;
      settlementRoundIdRef.current = detail?.roundId ?? null;
      settlementResultIdRef.current = detail?.resultMessageId ?? null;
      setBubblePosition(null);
      setGuideStage('settlement-history');
      window.dispatchEvent(new Event('guide-clear-visuals'));
    };
    const onGuidePointsOpened = () => {
      if (guideStageRef.current !== 'points-entry') return;
      setGuideStage('points-record');
      window.dispatchEvent(new Event('guide-clear-visuals'));
    };
    window.addEventListener('guide-selection-complete', onSelectionComplete);
    window.addEventListener('guide-text-message-sent', onGuideTextMessageSent);
    window.addEventListener('guide-stance-selected', onStanceSelected);
    window.addEventListener('guide-send-selected', onGuideSendSelected);
    window.addEventListener('guide-settlement-opened', onGuideSettlementOpened);
    window.addEventListener('guide-settle-selected', onGuideSettleSelected);
    window.addEventListener('guide-settlement-confirmed', onGuideSettlementConfirmed);
    window.addEventListener('guide-points-opened', onGuidePointsOpened);
    const onTarget = (event: Event) => {
      const detail = (event as CustomEvent<GuideTargetDetail>).detail;
      targetRef.current = detail;
      setTarget(detail);
      let attempts = 0;
      const locate = () => {
        const element = document.querySelector<HTMLElement>(`[data-msgid="${CSS.escape(detail.messageId)}"]`);
        if (!element && attempts++ < 12) { window.setTimeout(locate, 120); return; }
        if (!element) return;
        element.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
        highlightedElementRef.current = element;
        element.style.boxShadow = 'var(--guide-target-shadow)';
        setBubblePosition(getBubblePosition(element.getBoundingClientRect()));
      };
      locate();
    };
    window.addEventListener('guide-target-ready', onTarget);
    window.dispatchEvent(new Event('guide-start'));
    return () => {
      if (highlightedElementRef.current) highlightedElementRef.current.style.boxShadow = '';
      window.removeEventListener('guide-selection-complete', onSelectionComplete);
      window.removeEventListener('guide-text-message-sent', onGuideTextMessageSent);
      window.removeEventListener('guide-stance-selected', onStanceSelected);
      window.removeEventListener('guide-send-selected', onGuideSendSelected);
      window.removeEventListener('guide-settlement-opened', onGuideSettlementOpened);
      window.removeEventListener('guide-settle-selected', onGuideSettleSelected);
      window.removeEventListener('guide-settlement-confirmed', onGuideSettlementConfirmed);
      window.removeEventListener('guide-points-opened', onGuidePointsOpened);
      window.removeEventListener('guide-target-ready', onTarget);
      window.dispatchEvent(new Event('guide-stop'));
    };
  }, [open]);

  useEffect(() => {
    if (!open || guideStage !== 'message-compose') {
      setMessageDraftReady(false);
      return;
    }
    const input = document.querySelector<HTMLTextAreaElement>('[data-guide-message-input="true"]');
    if (!input) return;
    const syncDraftState = () => setMessageDraftReady(input.value.trim().length > 0);
    syncDraftState();
    input.addEventListener('input', syncDraftState);
    return () => input.removeEventListener('input', syncDraftState);
  }, [open, guideStage]);

  useEffect(() => {
    if (!open || completed) return;
    const getAllowedTargetSelector = () => {
      if (guideStage === 'message-compose') return '[data-guide-message-input="true"]';
      if (guideStage === 'message-contribution' || guideStage === 'contribution') return '[data-guide-contribution-stake="true"]';
      if (guideStage === 'message-consumption' || guideStage === 'consumption') return '[data-guide-contribution-consumption="true"]';
      if (guideStage === 'message-send') return '[data-guide-text-message-send="true"]';
      if (guideStage === 'message' && target?.messageId) return `[data-msgid="${CSS.escape(target.messageId)}"]`;
      if (guideStage === 'staging') return '[data-guide-selection-staging="true"]';
      if (guideStage === 'stance') return '[data-guide-stance-type="true"]';
      if (guideStage === 'send') return '[data-guide-send="true"]';
      if (guideStage === 'settlement-view' && target?.messageId) return `[data-guide-settlement-entry="true"][data-guide-target-message="${CSS.escape(target.messageId)}"]`;
      if (guideStage === 'settle') return '[data-guide-settle="true"]';
      if (guideStage === 'settlement-confirm') return '[data-guide-settlement-message="true"]';
      if (guideStage === 'settlement-confirm-action') return '[data-guide-settlement-confirm="true"]';
      if (guideStage === 'settlement-history' && settlementRoundIdRef.current) return `[data-guide-settlement-history="${CSS.escape(settlementRoundIdRef.current)}"]`;
      if (guideStage === 'points-entry') return '[data-guide-points="true"]';
      if (guideStage === 'points-record') return '[data-guide-points-panel="true"]';
      return null;
    };
    const showInvalidAction = (event: Event) => {
      const now = Date.now();
      if (now - lastInvalidActionAtRef.current < 80) return;
      lastInvalidActionAtRef.current = now;
      const pointerEvent = event as MouseEvent;
      const eventTarget = event.target;
      const targetElement = eventTarget instanceof Element ? eventTarget : null;
      const rect = targetElement?.getBoundingClientRect();
      const left = Number.isFinite(pointerEvent.clientX) && pointerEvent.clientX > 0 ? pointerEvent.clientX : (rect?.left ?? window.innerWidth / 2) + (rect?.width ?? 0) / 2;
      const top = Number.isFinite(pointerEvent.clientY) && pointerEvent.clientY > 0 ? pointerEvent.clientY : (rect?.top ?? window.innerHeight / 2) + (rect?.height ?? 0) / 2;
      setInvalidAction({ left, top });
      if (invalidActionTimerRef.current !== null) window.clearTimeout(invalidActionTimerRef.current);
      invalidActionTimerRef.current = window.setTimeout(() => {
        setInvalidAction(null);
        invalidActionTimerRef.current = null;
      }, 500);
    };
    const blockInvalidOperation = (event: Event) => {
      const eventTarget = event.target;
      if (!(eventTarget instanceof Element)) return;
      if (eventTarget.closest('[data-guide-bubble="true"] button')) return;
      if (guideStage === 'staging' && eventTarget.closest('[data-guide-selection-staging="true"] button')) {
        event.preventDefault();
        event.stopPropagation();
        showInvalidAction(event);
        return;
      }
      const allowedTargetSelector = getAllowedTargetSelector();
      if (allowedTargetSelector && eventTarget.closest(allowedTargetSelector)) return;
      event.preventDefault();
      event.stopPropagation();
      showInvalidAction(event);
    };
    document.addEventListener('pointerdown', blockInvalidOperation, true);
    document.addEventListener('click', blockInvalidOperation, true);
    document.addEventListener('keydown', blockInvalidOperation, true);
    return () => {
      document.removeEventListener('pointerdown', blockInvalidOperation, true);
      document.removeEventListener('click', blockInvalidOperation, true);
      document.removeEventListener('keydown', blockInvalidOperation, true);
      if (invalidActionTimerRef.current !== null) window.clearTimeout(invalidActionTimerRef.current);
    };
  }, [open, completed, guideStage, target?.messageId]);

  useEffect(() => {
    if (!open) return;
    const clearHighlight = () => {
      if (highlightedElementRef.current) highlightedElementRef.current.style.boxShadow = '';
    };
    window.addEventListener('guide-clear-visuals', clearHighlight);
    return () => window.removeEventListener('guide-clear-visuals', clearHighlight);
  }, [open]);

  useEffect(() => {
    if (!open || completed || (guideStage !== 'message-compose' && guideStage !== 'message-contribution' && guideStage !== 'message-consumption' && guideStage !== 'message-send' && guideStage !== 'staging' && guideStage !== 'stance' && guideStage !== 'contribution' && guideStage !== 'consumption' && guideStage !== 'send' && guideStage !== 'settlement-view' && guideStage !== 'settle' && guideStage !== 'settlement-confirm' && guideStage !== 'settlement-confirm-action' && guideStage !== 'settlement-history' && guideStage !== 'points-entry' && guideStage !== 'points-record')) return;
    const elements = guideStage === 'message-compose'
      ? [document.querySelector<HTMLElement>('[data-guide-message-input="true"]')]
      : guideStage === 'message-contribution'
        ? [document.querySelector<HTMLElement>('[data-guide-contribution-stake="true"]')]
        : guideStage === 'message-consumption'
          ? [document.querySelector<HTMLElement>('[data-guide-contribution-consumption="true"]')]
      : guideStage === 'message-send'
        ? [document.querySelector<HTMLElement>('[data-guide-text-message-send="true"]')]
      : guideStage === 'staging'
      ? [document.querySelector<HTMLElement>('[data-guide-selection-staging="true"]')]
      : guideStage === 'stance'
        ? Array.from(document.querySelectorAll<HTMLElement>('[data-guide-stance-type="true"]'))
        : guideStage === 'contribution'
          ? [document.querySelector<HTMLElement>('[data-guide-contribution-stake="true"]')]
          : guideStage === 'consumption'
            ? [document.querySelector<HTMLElement>('[data-guide-contribution-consumption="true"]')]
            : guideStage === 'send'
              ? [document.querySelector<HTMLElement>('[data-guide-send="true"]')]
              : guideStage === 'settlement-view'
                ? [document.querySelector<HTMLElement>(`[data-guide-settlement-entry="true"][data-guide-target-message="${CSS.escape(target?.messageId ?? '')}"]`)]
                : guideStage === 'settle'
                  ? [document.querySelector<HTMLElement>('[data-guide-settle="true"]')]
                  : guideStage === 'settlement-confirm'
                    ? [document.querySelector<HTMLElement>('[data-guide-settlement-message="true"]')]
                    : guideStage === 'settlement-confirm-action'
                      ? [document.querySelector<HTMLElement>('[data-guide-settlement-confirm="true"]')]
                      : guideStage === 'settlement-history'
                        ? [document.querySelector<HTMLElement>(`[data-guide-settlement-history="${CSS.escape(settlementRoundIdRef.current ?? '')}"]`)]
                        : guideStage === 'points-entry'
                          ? [document.querySelector<HTMLElement>('[data-guide-points="true"]')]
                          : [getPointsRecordTarget(settlementRoundIdRef.current, settlementResultIdRef.current)];
    const highlightedElements = elements.filter((element): element is HTMLElement => Boolean(element));
    let appliedElements: HTMLElement[] = [];
    const applyHighlight = () => {
      const currentElements = guideStage === 'points-record'
        ? [getPointsRecordTarget(settlementRoundIdRef.current, settlementResultIdRef.current)].filter((element): element is HTMLElement => Boolean(element))
        : (guideStage === 'message-compose' || guideStage === 'message-contribution' || guideStage === 'message-consumption' || guideStage === 'message-send' || guideStage === 'settle' || guideStage === 'settlement-confirm' || guideStage === 'settlement-confirm-action' || guideStage === 'settlement-history' || guideStage === 'points-entry')
        ? [document.querySelector<HTMLElement>(guideStage === 'settle'
          ? '[data-guide-settle="true"]'
          : guideStage === 'message-compose'
            ? '[data-guide-message-input="true"]'
          : guideStage === 'message-contribution'
            ? '[data-guide-contribution-stake="true"]'
          : guideStage === 'message-consumption'
            ? '[data-guide-contribution-consumption="true"]'
          : guideStage === 'message-send'
            ? '[data-guide-text-message-send="true"]'
          : guideStage === 'settlement-confirm'
            ? '[data-guide-settlement-message="true"]'
            : guideStage === 'settlement-confirm-action'
              ? '[data-guide-settlement-confirm="true"]'
              : guideStage === 'settlement-history'
                ? `[data-guide-settlement-history="${CSS.escape(settlementRoundIdRef.current ?? '')}"]`
                : '[data-guide-points="true"]')].filter((element): element is HTMLElement => Boolean(element))
        : highlightedElements;
      appliedElements.filter(element => !currentElements.includes(element)).forEach(element => { element.style.boxShadow = ''; });
      currentElements.forEach(element => {
        element.style.boxShadow = guideStage === 'settlement-confirm'
          ? 'inset 0 0 0 var(--guide-target-ring)'
          : '0 0 0 var(--guide-target-ring)';
      });
      return currentElements;
    };
    appliedElements = applyHighlight();
    const timer = guideStage === 'points-record' || (guideStage === 'message-compose' || guideStage === 'message-contribution' || guideStage === 'message-consumption' || guideStage === 'message-send' || guideStage === 'settle' || guideStage === 'settlement-confirm' || guideStage === 'settlement-confirm-action' || guideStage === 'settlement-history' || guideStage === 'points-entry') && appliedElements.length === 0
      ? window.setInterval(() => { appliedElements = applyHighlight(); }, 100)
      : null;
    return () => {
      if (timer !== null) window.clearInterval(timer);
      appliedElements.forEach(element => {
        element.style.boxShadow = '';
      });
    };
  }, [open, completed, guideStage]);

  useEffect(() => {
    if (!open || completed) return;
    let locatedPointsRecord: HTMLElement | null = null;
    const updateHint = () => {
      const targetElement = guideStage === 'message-compose'
        ? document.querySelector<HTMLElement>('[data-guide-message-input="true"]')
        : guideStage === 'message-contribution'
          ? document.querySelector<HTMLElement>('[data-guide-contribution-stake="true"]')
        : guideStage === 'message-consumption'
          ? document.querySelector<HTMLElement>('[data-guide-contribution-consumption="true"]')
        : guideStage === 'message-send'
          ? document.querySelector<HTMLElement>('[data-guide-text-message-send="true"]')
        : guideStage === 'staging'
        ? document.querySelector<HTMLElement>('[data-guide-selection-staging="true"]')
        : guideStage === 'stance'
          ? (() => {
            const elements = Array.from(document.querySelectorAll<HTMLElement>('[data-guide-stance-type="true"]'));
            const rects = elements.map(element => element.getBoundingClientRect());
            if (rects.length === 0) return null;
            const left = Math.min(...rects.map(rect => rect.left));
            const top = Math.min(...rects.map(rect => rect.top));
            const right = Math.max(...rects.map(rect => rect.right));
            const bottom = Math.max(...rects.map(rect => rect.bottom));
            return new DOMRect(left, top, right - left, bottom - top);
          })()
        : guideStage === 'contribution'
          ? document.querySelector<HTMLElement>('[data-guide-contribution-stake="true"]')
        : guideStage === 'consumption'
          ? document.querySelector<HTMLElement>('[data-guide-contribution-consumption="true"]')
        : guideStage === 'send'
          ? document.querySelector<HTMLElement>('[data-guide-send="true"]')
        : guideStage === 'settlement-view'
          ? document.querySelector<HTMLElement>(`[data-guide-settlement-entry="true"][data-guide-target-message="${CSS.escape(target?.messageId ?? '')}"]`)
        : guideStage === 'settle'
          ? document.querySelector<HTMLElement>('[data-guide-settle="true"]')
        : guideStage === 'settlement-confirm'
          ? document.querySelector<HTMLElement>('[data-guide-settlement-message="true"]')
        : guideStage === 'settlement-confirm-action'
          ? document.querySelector<HTMLElement>('[data-guide-settlement-confirm="true"]')
        : guideStage === 'settlement-history'
          ? document.querySelector<HTMLElement>(`[data-guide-settlement-history="${CSS.escape(settlementRoundIdRef.current ?? '')}"]`)
        : guideStage === 'points-entry'
          ? document.querySelector<HTMLElement>('[data-guide-points="true"]')
        : guideStage === 'points-record'
          ? getPointsRecordTarget(settlementRoundIdRef.current, settlementResultIdRef.current)
        : target?.messageId
          ? document.querySelector<HTMLElement>(`[data-msgid="${CSS.escape(target.messageId)}"]`)
          : null;
      if (!targetElement) {
        setGuideMaskRect(null);
        if (guideStage === 'settlement-history' || guideStage === 'points-entry' || guideStage === 'points-record') setBubblePosition(null);
        return;
      }
      if (guideStage === 'points-record' && targetElement instanceof HTMLElement && !targetElement.matches('[data-guide-points-panel="true"]') && targetElement !== locatedPointsRecord) {
        locatedPointsRecord = targetElement;
        targetElement.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
      const targetRect = targetElement instanceof DOMRect ? targetElement : targetElement.getBoundingClientRect();
      setGuideMaskRect({ top: targetRect.top, left: targetRect.left, width: targetRect.width, height: targetRect.height });
      setBubblePosition(current => getBubblePosition(targetRect, bubbleRef.current?.offsetHeight || current?.height || 340));
    };
    updateHint();
    const timer = window.setInterval(updateHint, guideStage === 'settlement-history' || guideStage === 'points-record' ? 100 : 500);
    window.addEventListener('resize', updateHint);
    window.addEventListener('scroll', updateHint, true);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('resize', updateHint);
      window.removeEventListener('scroll', updateHint, true);
    };
  }, [open, completed, guideStage, target?.messageId]);

  useLayoutEffect(() => {
    if (!open || completed || !bubbleRef.current) return;
    const measuredHeight = bubbleRef.current.offsetHeight;
    if (!measuredHeight) return;
    const targetElement = guideStage === 'message-compose'
      ? document.querySelector<HTMLElement>('[data-guide-message-input="true"]')
      : guideStage === 'message-contribution'
        ? document.querySelector<HTMLElement>('[data-guide-contribution-stake="true"]')
        : guideStage === 'message-consumption'
          ? document.querySelector<HTMLElement>('[data-guide-contribution-consumption="true"]')
      : guideStage === 'message-send'
        ? document.querySelector<HTMLElement>('[data-guide-text-message-send="true"]')
        : guideStage === 'staging'
      ? document.querySelector<HTMLElement>('[data-guide-selection-staging="true"]')
      : guideStage === 'stance'
        ? (() => {
          const elements = Array.from(document.querySelectorAll<HTMLElement>('[data-guide-stance-type="true"]'));
          const rects = elements.map(element => element.getBoundingClientRect());
          if (rects.length === 0) return null;
          const left = Math.min(...rects.map(rect => rect.left));
          const top = Math.min(...rects.map(rect => rect.top));
          const right = Math.max(...rects.map(rect => rect.right));
          const bottom = Math.max(...rects.map(rect => rect.bottom));
          return new DOMRect(left, top, right - left, bottom - top);
        })()
        : guideStage === 'contribution'
          ? document.querySelector<HTMLElement>('[data-guide-contribution-stake="true"]')
        : guideStage === 'consumption'
          ? document.querySelector<HTMLElement>('[data-guide-contribution-consumption="true"]')
        : guideStage === 'send'
          ? document.querySelector<HTMLElement>('[data-guide-send="true"]')
        : guideStage === 'settlement-view'
          ? document.querySelector<HTMLElement>(`[data-guide-settlement-entry="true"][data-guide-target-message="${CSS.escape(target?.messageId ?? '')}"]`)
        : guideStage === 'settle'
          ? document.querySelector<HTMLElement>('[data-guide-settle="true"]')
        : guideStage === 'settlement-confirm'
          ? document.querySelector<HTMLElement>('[data-guide-settlement-message="true"]')
        : guideStage === 'settlement-confirm-action'
          ? document.querySelector<HTMLElement>('[data-guide-settlement-confirm="true"]')
        : guideStage === 'settlement-history'
          ? document.querySelector<HTMLElement>(`[data-guide-settlement-history="${CSS.escape(settlementRoundIdRef.current ?? '')}"]`)
        : guideStage === 'points-entry'
          ? document.querySelector<HTMLElement>('[data-guide-points="true"]')
        : guideStage === 'points-record'
          ? getPointsRecordTarget(settlementRoundIdRef.current, settlementResultIdRef.current)
        : target?.messageId
          ? document.querySelector<HTMLElement>(`[data-msgid="${CSS.escape(target.messageId)}"]`)
          : null;
    if (!targetElement) return;
    const targetRect = targetElement instanceof DOMRect ? targetElement : targetElement.getBoundingClientRect();
    setBubblePosition(getBubblePosition(targetRect, measuredHeight));
  }, [open, completed, guideStage, target?.messageId]);

  const guideButtonStyle = { padding: '6px 16px', border: '1px solid var(--line-86efac)', borderRadius: 5, background: 'var(--surface-14532d)', color: 'var(--ink-dcfce7)', cursor: 'pointer' as const, fontSize: 12 };

  if (!open) return null;

  if (completed) {
    return <PromptModal open title={t('与会者引导完成')} confirmText={t('完成')} onConfirm={onClose} lockScroll={false} message={
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: 30, color: 'var(--ink-86efac)' }}>✓</div>
          <p style={{ margin: 0, color: 'var(--ink-d4d4d8)', fontSize: 13, lineHeight: 1.7 }}>{t('接下来，请对世界做出重要指示。')}<br />{t('比如：你认为贡献点能超越比特币吗？')}</p>
        </div>
      } />;
  }

  return createPortal(
    <div data-guide-overlay="true" style={{ position: 'fixed', inset: 0, zIndex: Z_INDEX.guide, pointerEvents: 'none' }}>
      {guideMaskRect && (
        <div data-guide-mask="true" aria-hidden="true" style={{ position: 'fixed', top: guideMaskRect.top, left: guideMaskRect.left, width: guideMaskRect.width, height: guideMaskRect.height, zIndex: 1, pointerEvents: 'none', boxShadow: '0 0 0 9999px var(--shadow-rgba-0-0-0-0-14)' }} />
      )}
      {invalidAction && (
        <div role="status" style={{ position: 'fixed', left: invalidAction.left, top: invalidAction.top, transform: 'translate(-50%, -120%)', zIndex: 5, padding: '5px 9px', borderRadius: 5, background: 'var(--surface-7f1d1d)', color: 'var(--ink-fee2e2)', fontSize: 12, whiteSpace: 'nowrap', boxShadow: '0 4px 14px var(--shadow-rgba-0-0-0-0-35)' }}>{t('当前步骤目标区域外有操作限制')}</div>
      )}
      {bubblePosition?.diagonalTail && (
        <svg aria-hidden="true" width={window.innerWidth} height={window.innerHeight} viewBox={`0 0 ${window.innerWidth} ${window.innerHeight}`} style={{ position: 'fixed', inset: 0, zIndex: 2, overflow: 'visible', pointerEvents: 'none' }}>
          <rect data-guide-background="true" x={bubblePosition.left} y={bubblePosition.top} width={Math.min(BUBBLE_MAX_WIDTH, window.innerWidth - 32)} height={bubblePosition.height} rx="16" fill="var(--guide-surface)" stroke="var(--guide-border)" strokeWidth="1" />
          <path d={bubblePosition.diagonalTail.path} fill="var(--guide-surface)" stroke="none" />
          <path d={bubblePosition.diagonalTail.outlinePath} fill="none" stroke="var(--guide-border)" strokeWidth="1" strokeLinecap="butt" />
        </svg>
      )}
      <div key={guideStage} ref={bubbleRef} data-guide-bubble="true" className="guide-bubble" style={{
        position: 'fixed', top: bubblePosition?.top ?? 24, left: bubblePosition?.left ?? 24, zIndex: 3, width: `min(${BUBBLE_MAX_WIDTH}px, calc(100vw - 32px))`, height: 'auto', minHeight: 0, boxSizing: 'border-box',
        padding: '15px 18px 18px', borderRadius: 16,
        background: 'transparent', color: 'var(--guide-text)',
        boxShadow: 'none', pointerEvents: 'auto',
      }}>
        <div style={{
          position: 'absolute', width: 32, height: 24, background: 'var(--guide-border)', zIndex: 1,
          display: bubblePosition?.tailVisible === false ? 'none' : undefined,
          ...(bubblePosition?.placement === 'left' ? { right: -31, top: (bubblePosition.tailOffset - 12), clipPath: 'polygon(0 0, 0 100%, 100% 34%)' } :
            bubblePosition?.placement === 'top' ? { width: 24, height: 32, left: (bubblePosition.tailOffset - 12), bottom: -31, clipPath: 'polygon(0 0, 100% 0, 68% 100%)' } :
              bubblePosition?.placement === 'bottom' ? { width: 24, height: 32, left: (bubblePosition.tailOffset - 12), top: -31, clipPath: 'polygon(0 100%, 100% 100%, 32% 0)' } :
                { left: -31, top: ((bubblePosition?.tailOffset ?? 12) - 12), clipPath: 'polygon(100% 0, 100% 100%, 0 66%)' }),
        }}>
          <div style={{
            position: 'absolute', background: 'var(--guide-surface)', zIndex: 1,
            ...(bubblePosition?.placement === 'left' ? { width: 32, height: 20, left: -1, top: 2, clipPath: 'polygon(0 0, 0 100%, 100% 34%)' } :
              bubblePosition?.placement === 'top' ? { width: 20, height: 32, left: 2, top: -1, clipPath: 'polygon(0 0, 100% 0, 68% 100%)' } :
                bubblePosition?.placement === 'bottom' ? { width: 20, height: 32, left: 2, bottom: -1, clipPath: 'polygon(0 100%, 100% 100%, 32% 0)' } :
                  { width: 32, height: 20, right: -1, top: 2, clipPath: 'polygon(100% 0, 100% 100%, 0 66%)' }),
          }} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <strong className="guide-title" style={{ color: 'var(--guide-title)' }}>{GUIDE_COPY[guideStage].title}</strong>
          <button type="button" data-dialog-close="true" onClick={onClose} style={{ flex: '0 0 28px', width: 28, height: 28, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', margin: 0, padding: 0, border: 0, borderRadius: 0, background: 'transparent', color: 'var(--ink-d4d4d8)', cursor: 'pointer', fontSize: 19, fontWeight: 400, lineHeight: 1 }} aria-label={t('关闭引导')}>×</button>
        </div>
        <div className="guide-copy" style={{ marginTop: 12, fontSize: 13, lineHeight: 1.65 }}>
          <div className="guide-kicker" style={{ color: 'var(--ink-a1a1aa)', fontSize: 11 }}>{t('操作')}</div>
          <div>{GUIDE_COPY[guideStage].operation}</div>
          <div className="guide-kicker" style={{ marginTop: 8, color: 'var(--ink-fcd34d)', fontSize: 12 }}>{t('提示')}</div>
          <div>{GUIDE_COPY[guideStage].prompt}</div>
          <div className="guide-kicker" style={{ marginTop: 8, color: 'var(--ink-a1a1aa)', fontSize: 12 }}>{t('说明')}</div>
          <div>{GUIDE_COPY[guideStage].description}</div>
          {target && <div style={{ marginTop: 8, color: 'var(--ink-a1a1aa)', fontSize: 11 }}>{t('目标消息ID：{0}', target.messageId)}</div>}
          {target?.title && <div style={{ marginTop: 4, color: 'var(--ink-d4d4d8)', fontSize: 12, lineHeight: 1.5, overflow: 'hidden', display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2 }}>{t('目标消息内容：{0}', target.title)}</div>}
          <div style={{ marginTop: 8, color: 'var(--ink-86efac)', fontSize: 12 }}>{GUIDE_COPY[guideStage].reminder}</div>
        </div>
        <div data-guide-actions="true" style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
          {guideStage === 'message-compose' && <button type="button" disabled={!messageDraftReady} onClick={() => { if (!messageDraftReady) return; setGuideStage('message-contribution'); window.dispatchEvent(new Event('guide-clear-visuals')); }} style={{ ...guideButtonStyle, background: messageDraftReady ? 'var(--surface-14532d)' : 'var(--surface-27272a)', color: messageDraftReady ? 'var(--ink-dcfce7)' : 'var(--ink-71717a)', cursor: messageDraftReady ? 'pointer' : 'not-allowed' }}>{t('下一步')}</button>}
          {guideStage === 'message-contribution' && <button type="button" onClick={() => { setGuideStage('message-consumption'); window.dispatchEvent(new Event('guide-clear-visuals')); }} style={guideButtonStyle}>{t('下一步')}</button>}
          {guideStage === 'message-consumption' && <button type="button" onClick={() => { setGuideStage('message-send'); window.dispatchEvent(new Event('guide-clear-visuals')); }} style={guideButtonStyle}>{t('下一步')}</button>}
          {guideStage === 'staging' && <button type="button" onClick={() => { setGuideStage('stance'); }} style={guideButtonStyle}>{t('下一步')}</button>}
          {guideStage === 'contribution' && <button type="button" onClick={() => { setGuideStage('consumption'); window.dispatchEvent(new Event('guide-clear-visuals')); }} style={guideButtonStyle}>{t('下一步')}</button>}
          {guideStage === 'consumption' && <button type="button" onClick={() => { setGuideStage('send'); window.dispatchEvent(new Event('guide-clear-visuals')); }} style={guideButtonStyle}>{t('下一步')}</button>}
          {guideStage === 'settlement-confirm' && <button type="button" onClick={(event) => { event.stopPropagation(); setGuideStage('settlement-confirm-action'); window.dispatchEvent(new Event('guide-clear-visuals')); }} style={guideButtonStyle}>{t('下一步')}</button>}
          {guideStage === 'settlement-history' && <button type="button" onClick={() => setGuideStage('points-entry')} style={guideButtonStyle}>{t('下一步')}</button>}
          {guideStage === 'points-record' && <button type="button" onClick={() => setCompleted(true)} style={guideButtonStyle}>{t('完成')}</button>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
