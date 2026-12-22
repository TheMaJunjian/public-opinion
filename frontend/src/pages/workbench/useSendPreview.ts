import { translate } from '../../i18n/messages';
import { useContext, useEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { api, type PreparedCommandBatch } from '../../api';
import type { WorkbenchSnapshot } from '../../data/workbench';
import { WorkbenchDrawingContext } from '../../context/WorkbenchDrawingContext';
import { useWorkbenchViewOnlyDrawing } from '../../components/WorkbenchLoadingBoundary';
import type { WorkbenchComposer, ComposerCheckpoint } from './useWorkbenchComposer';

interface Options {
  reviewContext?: import('@gonglun/core').ReviewContext;
  composer: WorkbenchComposer; owner: string; scope: string; liveSequence: number;
  sendInFlightRef: { current: boolean };
  canPrepare(): boolean;
  work(): Promise<void>;
  captureTransient(work: () => Promise<unknown>): Promise<void>;
  showSendPreview(pages: WorkbenchSnapshot[], ids: string[]): void;
  clearSendPreview(): void;
  confirmSendPreview(pages: WorkbenchSnapshot[]): void;
  error(message: string): void;
  onCommitted?(prepared: PreparedCommandBatch): void;
  viewport?: RefObject<HTMLElement | null>;
  /** A reader owns its own quote and submission. Share just the drawing, pins and centering. */
  readerPreview?: { ids: string[]; target: string; viewMode: 'list' | 'graph'; compact: boolean };
}
interface Preview { prepared: PreparedCommandBatch; consumed: ComposerCheckpoint; stamp: string; baseSequence: number; ids: string[]; snapshots: WorkbenchSnapshot[] }

// Center the pair when possible. On a crowded graph the draft takes priority,
// with room for its outline, even when the original is several screens away.
function frameReply(start: number, end: number, originalStart: number, originalEnd: number, size: number) {
  const center = (Math.min(start, originalStart) + Math.max(end, originalEnd) - size) / 2;
  return Math.min(start - 16, Math.max(end + 16 - size, center));
}

export function useSendPreview(options: Options) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [phase, setPhase] = useState<'idle' | 'preparing' | 'sending'>('idle');
  const [uncertain, setUncertain] = useState(false);
  const busy = useRef(false), generation = useRef(0), abort = useRef<AbortController | null>(null);
  const origin = useRef<{top:number;left:number} | null>(null), revealed = useRef<string | null>(null);
  const drawing = useContext(WorkbenchDrawingContext);
  const stamp = JSON.stringify(options.composer.capture());
  const stale = !!preview && (stamp !== preview.stamp || options.liveSequence > preview.baseSequence);
  const owner = `${options.owner}:${options.scope}:${JSON.stringify(options.reviewContext)}`;
  const latest = useRef(options); latest.current = options;
  const reader = options.readerPreview;
  const ids = reader?.ids ?? preview?.ids;
  const readerMode = reader?.viewMode;
  const revealKey = reader ? `${reader.ids[0]}:${reader.viewMode}:${reader.compact}` : preview?.prepared.envelope.requestId;
  const originalId = reader?.viewMode === 'graph' ? reader.target : undefined;
  useEffect(() => {
    if (!ids || !revealKey || stale || revealed.current === revealKey || !options.viewport) return;
    let frame=0; const started=performance.now();
    let measured: HTMLElement | undefined;
    const reveal=()=>{
      if (drawing?.failure || performance.now()-started>30000) return;
      const viewport = options.viewport?.current;
      // The toolbar changes mode before the lazy destination has necessarily
      // replaced the old scene. The two cards have the same message ID.
      const scene = readerMode === 'list' ? viewport?.querySelector('[data-virtual-message-list]') : viewport;
      const card = (id: string) => scene?.querySelector<HTMLElement>(`[data-msgid="${id}"]`)
        ?? scene?.querySelector<HTMLElement>(`[data-jump-msgids~="${id}"]`);
      const target = readerMode ? card(ids[0]!) : ids.map(card).find(Boolean);
      if (!viewport || !target || drawing?.pending || (readerMode === 'graph' && target.closest('[data-virtual-message-list]'))) {
        measured = undefined; frame = requestAnimationFrame(reveal); return;
      }
      const bounds = viewport.getBoundingClientRect(), rect = target.getBoundingClientRect();
      // A lazy view may mount the card before its virtual row has been measured.
      // Wait for a paint with the same card before consuming this reveal.
      if (readerMode && (!rect.height || !rect.width || !bounds.height || !bounds.width || measured !== target)) {
        measured = target; frame = requestAnimationFrame(reveal); return;
      }
      const original = originalId && Array.from(viewport.querySelectorAll<HTMLElement>('[data-msgid]'))
        .find(card => card.dataset.msgid === originalId)?.getBoundingClientRect();
      const scale = readerMode && viewport.offsetWidth ? bounds.width / viewport.offsetWidth : 1;
      if (original) {
        viewport.scrollLeft += (frameReply(rect.left, rect.right, original.left, original.right, bounds.width) - bounds.left) / scale;
        viewport.scrollTop += (frameReply(rect.top, rect.bottom, original.top, original.bottom, bounds.height) - bounds.top) / scale;
      } else {
        viewport.scrollTop += (rect.top - bounds.top - Math.max(50,(bounds.height - rect.height)/2)) / scale;
        viewport.scrollLeft += (rect.left - bounds.left - Math.max(0,(bounds.width - rect.width)/2)) / scale;
      }
      revealed.current = revealKey;
    };
    frame=requestAnimationFrame(reveal);return()=>cancelAnimationFrame(frame);
  }, [ids, revealKey, originalId, readerMode, stale, drawing, options.viewport]);
  useWorkbenchViewOnlyDrawing(!!ids || phase !== 'idle');
  useEffect(() => {
    busy.current = false; latest.current.sendInFlightRef.current = false;
    origin.current = null; revealed.current = null;
    setPreview(null); setPhase('idle'); setUncertain(false);
    return () => { generation.current++; abort.current?.abort(); latest.current.clearSendPreview(); };
  }, [owner]);

  async function prepare() {
    if (!latest.current.canPrepare() || busy.current || options.sendInFlightRef.current || uncertain || drawing?.pending || drawing?.failure) return;
    busy.current = true; setPhase('preparing'); options.error('');
    const version = ++generation.current, original = JSON.stringify(options.composer.capture());
    if (!preview && options.viewport?.current) origin.current = {top:options.viewport.current.scrollTop,left:options.viewport.current.scrollLeft};
    abort.current?.abort(); const controller = new AbortController(); abort.current = controller;
    try {
      let prepared: PreparedCommandBatch | null = null;
      options.sendInFlightRef.current = true;
      let consumed: ComposerCheckpoint;
      try {
        // Rebuild send dependencies from live records before rehearsing again.
        // Otherwise a simulated JOIN can be mistaken for an existing placement.
        if (preview) flushSync(() => options.clearSendPreview());
        const source = latest.current;
        consumed = await source.composer.captureTransient(() => source.captureTransient(async () => {
          prepared = await api.prepareCommandBatch(source.work, preview?.prepared, source.reviewContext);
        }));
      } finally {
        options.sendInFlightRef.current = false;
        if (preview && version === generation.current) options.showSendPreview(preview.snapshots, preview.ids);
      }
      if (!prepared) return;
      const captured = prepared as PreparedCommandBatch;
      const result = await api.previewCommandBatch(captured, [options.scope], controller.signal);
      if (version !== generation.current || original !== JSON.stringify(latest.current.composer.capture())) return;
      options.showSendPreview(result.snapshots, result.messageIds);
      setPreview({ prepared: captured, consumed, stamp: original, baseSequence: result.baseSequence, ids: result.messageIds, snapshots: result.snapshots });
    } catch (error) {
      if (version === generation.current && !(error instanceof Error && error.name === 'AbortError')) options.error(error instanceof Error ? error.message : translate('预览失败，请重试'));
    } finally { if (version === generation.current) { busy.current = false; setPhase('idle'); } }
  }
  function cancel() {
    if (phase === 'sending') return;
    generation.current++; abort.current?.abort(); busy.current = false;
    options.clearSendPreview(); setPreview(null); setPhase('idle'); setUncertain(false);
    if (origin.current && options.viewport?.current) { options.viewport.current.scrollTop=origin.current.top;options.viewport.current.scrollLeft=origin.current.left; }
    origin.current = null; revealed.current = null;
  }
  async function confirm() {
    if (!preview || stale && !uncertain || busy.current || drawing?.pending || drawing?.failure) return;
    const version = generation.current;
    busy.current = true; options.sendInFlightRef.current = true; setPhase('sending'); options.error('');
    try {
      const committed = await api.confirmCommandPreview(preview.prepared);
      if (!committed.snapshots?.length) {
        options.error(translate('发送已提交，正在核对显示结果。请等待同步完成。'));
        // Keep the preview until the normal catalog catches up rather than flashing old data.
        await new Promise<void>(resolve => {
          const started = Date.now();
          const poll = () => committed.sequence !== undefined && latest.current.liveSequence >= committed.sequence || Date.now() - started > 10000 ? resolve() : setTimeout(poll, 100);
          poll();
        });
        if (committed.sequence === undefined || latest.current.liveSequence < committed.sequence)
          throw Object.assign(new Error(translate('发送已提交，显示尚未同步。请再次确认以核对同一笔发送。')), { unknownOutcome:true });
      }
      if (version !== generation.current) return;
      options.error('');
      options.confirmSendPreview(committed.snapshots ?? []);
      if (JSON.stringify(latest.current.composer.capture()) === preview.stamp) options.composer.restore(preview.consumed);
      options.onCommitted?.(preview.prepared);
      setPreview(null);
      setUncertain(false);
      origin.current = null;
    } catch (error) {
      if (version !== generation.current) return;
      if (error && typeof error === 'object' && 'unknownOutcome' in error && error.unknownOutcome) setUncertain(true);
      options.error(error instanceof Error ? error.message : translate('发送失败，预览与输入已保留'));
    }
    finally { busy.current = false; options.sendInFlightRef.current = false; if (version === generation.current) setPhase('idle'); }
  }
  return { active: !!ids, phase, stale, uncertain, ids: ids ?? [], prepare, cancel, confirm,
    ready: !!preview && (!stale || uncertain) && phase === 'idle' && !drawing?.failure };
}
