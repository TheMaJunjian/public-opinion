import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { OperationProgressDialog } from './OperationFeedback';
import ErrorBoundary from './ErrorBoundary';
import { cancelWorkbenchDrawing, manageWorkbenchDrawing } from '../utils/workbenchActivity';
import { createWorkbenchDrawingTasks, WorkbenchDrawingContext, WORKBENCH_DRAWING_TIMEOUT_MS, watchWorkbenchDrawingDeadline, type DrawingFailure } from '../context/WorkbenchDrawingContext';

type Phase = 'loading' | 'drawing' | 'sending' | 'ready';
const LoadingContext = createContext<(phase: Phase, resetFailure?: boolean) => void>(() => undefined);
type SendDestination = 'server' | 'local' | 'github' | 'wps' | 'feishu' | 'mail';
const sendingNotice = {
  mail: '正在将发言写入归档邮箱…',
  server: '正在等待服务器确认发送，请勿重复提交。',
  local: '正在保存本地文档，请勿重复提交。',
  github: '正在等待 GitHub 确认收到发言，请勿重复提交。',
  wps: '正在等待 WPS 确认收到发言，请勿重复提交。',
  feishu: '正在等待飞书数据表确认收到发言，请勿重复提交。',
};
const sendWaitNotice = {
  mail: '邮箱尚未确认保存，请同步讨论查看结果。',
  server: '等待已超过 60 秒，发送结果尚未确认。已恢复界面；请先核对记录，不要重复提交。',
  local: '保存等待已超过 60 秒，结果尚未确认。已恢复界面；请先核对本机保存记录，不要重复提交。',
  github: '已等待超过 60 秒，仍在确认 GitHub 是否已收到发言。已恢复界面，请先同步讨论查看结果。',
  wps: '已等待超过 60 秒，仍在确认 WPS 是否已收到发言。已恢复界面，请先同步讨论查看结果。',
  feishu: '飞书尚未确认收到发言。请同步讨论查看结果。',
};
const SendingContext = createContext<(sending: boolean, destination?: SendDestination) => void>(() => undefined);
const ViewOnlyDrawingContext = createContext<(active: boolean) => void>(() => undefined);
type DrawingPreparation = (work: () => void | Promise<void>, onCancel?: () => void, kind?: 'loading' | 'projection') => () => void;
const DrawingPreparationContext = createContext<DrawingPreparation | null>(null);
export const WORKBENCH_REQUEST_WAIT_MS = 60_000;
const taskNames = { loading: '消息加载', module: '界面加载', projection: '消息整理', measurement: '尺寸测量', overlays: '连线绘制', positioning: '消息定位', fonts: '字体加载', render: '页面绘制' };

/** Keep the loading dialog outside the expensive workbench render. */
export default function WorkbenchLoadingBoundary({ children }: { children: ReactNode }) {
  const [attempt, setAttempt] = useState(() => ({ tasks: createWorkbenchDrawingTasks(), key: 0 }));
  const { tasks } = attempt;
  const foregroundRevision = useSyncExternalStore(tasks.subscribe, () => tasks.foregroundRevision);
  const stage = useSyncExternalStore(tasks.subscribe, () => tasks.stage);
  const lastStage = useRef<NonNullable<typeof stage>>('drawing');
  if (stage) lastStage.current = stage;
  const readyCommit = useRef<{ tasks: typeof tasks; revision: number }>();
  const [failure, setFailure] = useState<DrawingFailure | null>(null);
  const [viewOnly, setViewOnly] = useState(false);
  const [cycle, setCycle] = useState(0);
  const [waitNotice, setWaitNotice] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ phase: Phase; sending: boolean; reason: 'loading' | 'sending'; destination?: SendDestination; drawingRevision?: number }>({ phase: 'loading', sending: false, reason: 'loading' });
  const { phase, reason, drawingRevision } = progress;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const reportLoading = useCallback((next: Phase, resetFailure = false) => {
    tasks.committed();
    if (resetFailure) { tasks.clearFailure(); setFailure(null); setCycle(value => value + 1); }
    if (next !== 'ready' && !tasks.failure) tasks.setBlocking(true);
    setProgress(previous => previous.sending ? previous : { ...previous, phase: next, reason: 'loading', drawingRevision: undefined });
  }, [tasks]);
  const reportSending = useCallback((sending: boolean, destination: SendDestination = 'server') => {
    if (sending) {
      tasks.clearFailure(); setFailure(null); setCycle(value => value + 1);
      tasks.setBlocking(true);
    }
    setProgress(previous => previous.sending === sending ? previous : { phase: tasks.failure ? 'ready' : sending ? 'sending' : 'drawing', sending, reason: 'sending', destination });
  }, [tasks]);
  const content = useRef<HTMLDivElement>(null);
  const finishDrawing = useRef<((completed?: boolean) => void) | null>(null);
  const drawingWait = useRef<{ tasks: typeof tasks; cycle: number; remaining: number } | null>(null);
  const preparations = useRef(new Set<{ schedule(): void; cancel(): void }>());
  const prepareDrawing = useCallback<DrawingPreparation>((work, onCancel, kind = 'projection') => {
    if (tasks.failure) { onCancel?.(); return () => {}; }
    const task = tasks.begin(kind);
    let frame = 0, paintFrame = 0, scheduled = false, disposed = false;
    const preparation = {
      schedule() {
        if (scheduled || disposed) return;
        scheduled = true;
        frame = requestAnimationFrame(() => { paintFrame = requestAnimationFrame(() => {
          if (disposed || !task.active) return;
          const complete = () => { preparations.current.delete(preparation); task.release(); };
          try {
            const pending = work();
            if (pending) void pending.then(complete, error => task.fail(error));
            else complete();
          } catch (error) { task.fail(error); }
        }); });
      },
      cancel() {
        if (disposed) return;
        disposed = true;
        preparations.current.delete(preparation); cancelAnimationFrame(frame); cancelAnimationFrame(paintFrame);
        task.cancel();
        onCancel?.();
      },
    };
    task.onCancel(preparation.cancel);
    preparations.current.add(preparation);
    tasks.committed(); tasks.setBlocking(true);
    setWaitNotice(null); setCycle(value => value + 1);
    setProgress(previous => ({ ...previous, phase: previous.phase === 'sending' ? 'sending' : 'drawing',
      reason: previous.phase === 'sending' ? 'sending' : 'loading', drawingRevision: undefined }));
    return preparation.cancel;
  }, [tasks]);
  const busy = phase !== 'ready' && !tasks.failure && !viewOnly;
  const displayStage = phase === 'loading' ? 'loading' : stage ?? lastStage.current;

  useLayoutEffect(() => {
    // Only a newly started foreground operation reopens the dialog. A request
    // that outlives its wait deadline must not immediately block the UI again.
    if (!tasks.foregroundPending || phaseRef.current !== 'ready' || tasks.failure || viewOnly) return;
    setWaitNotice(null); setCycle(value => value + 1);
    setProgress(previous => ({ ...previous, phase: 'drawing', reason: 'loading', drawingRevision: undefined }));
  }, [foregroundRevision, tasks, viewOnly]);

  useLayoutEffect(() => {
    if (phase === 'drawing' && !tasks.failure) for (const preparation of preparations.current) preparation.schedule();
  }, [phase, cycle, tasks]);
  useLayoutEffect(() => () => { for (const preparation of preparations.current) preparation.cancel(); }, []);

  useEffect(() => { setWaitNotice(null); }, [cycle, attempt.key]);
  useEffect(() => {
    if (phase !== 'loading' && phase !== 'sending') return;
    const timer = setTimeout(() => {
      setWaitNotice(phase === 'sending'
        ? sendWaitNotice[progress.destination ?? 'server']
        : '加载等待已超过 60 秒，已恢复界面；数据尚未准备完成，可稍后重试。');
      // This releases presentation only. The write and its duplicate guard keep their owner.
      setProgress(previous => previous.phase === phase ? { ...previous, phase: 'ready' } : previous);
    }, WORKBENCH_REQUEST_WAIT_MS);
    return () => clearTimeout(timer);
  }, [phase, cycle, progress.destination]);

  useLayoutEffect(() => {
    const failed = () => {
      if (!tasks.failure) return;
      setFailure(tasks.failure);
      setProgress(previous => previous.phase === 'ready' && previous.drawingRevision === undefined
        ? previous : { ...previous, phase: 'ready', drawingRevision: undefined });
    };
    const unsubscribe = tasks.subscribe(failed);
    failed(); // A child layout effect may have failed before subscription.
    return unsubscribe;
  }, [tasks]);

  useLayoutEffect(() => {
    // A task can register in a child layout effect in this very commit.
    // Recheck before publishing completion or removing interaction guards.
    if (phase === 'ready' && drawingRevision !== undefined
      && (readyCommit.current?.tasks !== tasks || readyCommit.current.revision !== drawingRevision)
      && (tasks.pending || tasks.revision !== drawingRevision)) {
      if (content.current) content.current.inert = !viewOnly;
      setProgress(previous => ({ ...previous, phase: 'drawing', drawingRevision: undefined }));
      return;
    }
    // A completed commit fence must not reopen for later background sync work.
    if (phase === 'ready') readyCommit.current = drawingRevision === undefined ? undefined : { tasks, revision: drawingRevision };
    tasks.setBlocking(busy);
    if (content.current) content.current.inert = busy;
    if (phase === 'drawing') {
      finishDrawing.current ??= manageWorkbenchDrawing();
    } else {
      finishDrawing.current?.(phase === 'ready' && !tasks.failure);
      finishDrawing.current = null;
      if (tasks.failure) cancelWorkbenchDrawing();
    }
  }, [busy, phase, drawingRevision, tasks, viewOnly]);

  useLayoutEffect(() => () => {
    finishDrawing.current?.(false);
    finishDrawing.current = null;
  }, []);

  useLayoutEffect(() => {
    if (phase !== 'drawing') return;
    let frame = 0, paintFrame = 0;
    let disposed = false;
    const schedule = () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(paintFrame);
      if (disposed || document.hidden || tasks.failure || tasks.pending) return;
      const revision = tasks.revision;
      // Cross a browser paint only after every registered task has committed.
      // This is a commit fence, not an elapsed-time or DOM-quiet heuristic.
      frame = requestAnimationFrame(() => {
        paintFrame = requestAnimationFrame(() => {
          if (disposed || tasks.failure || tasks.pending || tasks.revision !== revision) return;
          setProgress(previous => previous.phase === 'drawing' && !tasks.failure && !tasks.pending && tasks.revision === revision
            ? { ...previous, phase: 'ready', drawingRevision: revision } : previous);
        });
      });
    };
    const unsubscribe = tasks.subscribe(schedule);
    document.addEventListener('visibilitychange', schedule);
    let fontTask: ReturnType<typeof tasks.begin> | undefined;
    const waitForFonts = () => {
      if (fontTask || tasks.failure || document.fonts?.status !== 'loading') return;
      const task = tasks.begin('fonts');
      fontTask = task;
      const complete = () => {
        if (fontTask === task) fontTask = undefined;
        task.release();
      };
      void document.fonts.ready.then(complete, error => task.fail(error));
    };
    document.fonts?.addEventListener?.('loading', waitForFonts);
    waitForFonts();
    schedule();
    return () => {
      disposed = true;
      unsubscribe();
      document.removeEventListener('visibilitychange', schedule);
      document.fonts?.removeEventListener?.('loading', waitForFonts);
      fontTask?.cancel();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(paintFrame);
    };
  }, [phase, tasks, cycle]);

  useLayoutEffect(() => {
    if (phase !== 'drawing' || tasks.failure) return;
    if (drawingWait.current?.tasks !== tasks || drawingWait.current.cycle !== cycle) {
      drawingWait.current = { tasks, cycle, remaining: WORKBENCH_DRAWING_TIMEOUT_MS };
    }
    // A failed ready-commit can return to drawing. Preserve this cycle's
    // elapsed time so repeated layout work cannot extend the deadline forever.
    return watchWorkbenchDrawingDeadline(() => tasks.abort({ kind: 'render', reason: 'timeout' }), drawingWait.current);
  }, [phase, tasks, cycle]);

  useLayoutEffect(() => {
    if (!busy) return;
    // Document-level workbench shortcuts also need to wait for drawing.
    const isProgressControl = (event: Event) => event.target instanceof Element && !!event.target.closest('[data-operation-progress="true"]');
    const blockShortcut = (event: KeyboardEvent) => { if (!isProgressControl(event)) event.stopImmediatePropagation(); };
    // Keep the viewport width unchanged while blocking scroll. Toggling body
    // overflow on close would resize the scene after the dialog had disappeared.
    const blockScroll = (event: Event) => { if (!isProgressControl(event)) event.preventDefault(); };
    window.addEventListener('keydown', blockShortcut, true);
    window.addEventListener('keyup', blockShortcut, true);
    window.addEventListener('wheel', blockScroll, { capture: true, passive: false });
    window.addEventListener('touchmove', blockScroll, { capture: true, passive: false });
    return () => {
      window.removeEventListener('keydown', blockShortcut, true);
      window.removeEventListener('keyup', blockShortcut, true);
      window.removeEventListener('wheel', blockScroll, true);
      window.removeEventListener('touchmove', blockScroll, true);
    };
  }, [busy]);

  return <WorkbenchDrawingContext.Provider value={tasks}><LoadingContext.Provider value={reportLoading}><SendingContext.Provider value={reportSending}><DrawingPreparationContext.Provider value={prepareDrawing}>
    {waitNotice && <div role="alert" style={{ padding: 12, background: 'var(--surface-3b2616)', color: 'var(--ink-fde68a)' }}>{waitNotice}</div>}
    {failure && <div role="alert" style={{ padding: 12, background: 'var(--surface-3b2616)', color: 'var(--ink-fde68a)' }}>
      {failure.reason === 'timeout' ? '绘制等待超过 30 秒，已停止等待并恢复操作。' : `${taskNames[failure.kind]}失败，已恢复操作。`}
      页面可能显示不完整，请重新加载。
      <button type="button" onClick={() => {
        setFailure(null);
        setProgress({ phase: 'loading', sending: false, reason: 'loading' });
        setAttempt(previous => ({ tasks: createWorkbenchDrawingTasks(), key: previous.key + 1 }));
      }} style={{ marginLeft: 12 }}>重新加载</button>
    </div>}
    <div key={attempt.key} ref={content} aria-busy={busy} style={{ display: 'contents' }}>
      <ViewOnlyDrawingContext.Provider value={setViewOnly}>
      <ErrorBoundary onError={error => tasks.abort({ kind: 'render', reason: 'error', error })}>{children}</ErrorBoundary>
      </ViewOnlyDrawingContext.Provider>
    </div>
    {busy && <OperationProgressDialog title={reason === 'sending' ? '正在发送' : displayStage === 'loading' ? '正在加载消息' : displayStage === 'positioning' ? '正在定位' : '正在绘制'}>
      <div data-workbench-progress-active="true">
        {phase === 'sending' ? sendingNotice[progress.destination ?? 'server'] : reason === 'sending'
          ? progress.destination && progress.destination !== 'server' ? '正在更新本地消息和关系，等待绘制完成。' : '正在完成消息绘制和新消息定位，请稍候。'
          : displayStage === 'loading' ? '正在加载消息数据，请稍候。'
          : displayStage === 'positioning' ? '正在定位目标消息，请稍候。' : '正在绘制消息与关系，请稍候。'}
        <p>完成后将自动关闭，并恢复工作区操作。</p>
      </div>
    </OperationProgressDialog>}
  </DrawingPreparationContext.Provider></SendingContext.Provider></LoadingContext.Provider></WorkbenchDrawingContext.Provider>;
}

/** Preview actions own their wait dialog; settled previews leave the composer usable. */
export function useWorkbenchViewOnlyDrawing(active: boolean) {
  const report = useContext(ViewOnlyDrawingContext);
  useLayoutEffect(() => { report(active); return () => report(false); }, [active, report]);
}

/** Errors must release the dialog as well, so the error remains visible. */
export function useWorkbenchLoadingProgress(loading: boolean, error: string | null, revision?: unknown) {
  const report = useContext(LoadingContext);
  const previous = useRef({ loading, revision });
  useLayoutEffect(() => {
    const resetFailure = previous.current.revision !== revision || (loading && !previous.current.loading);
    previous.current = { loading, revision };
    report(error ? 'ready' : loading ? 'loading' : 'drawing', resetFailure);
  }, [report, loading, error, revision]);
}

/** Paint progress before committing DOM work that can prevent the browser responding. */
export function useWorkbenchDrawingPreparation() {
  const prepare = useContext(DrawingPreparationContext);
  return useCallback<DrawingPreparation>((work, onCancel, kind) => {
    if (prepare) return prepare(work, onCancel, kind);
    void work(); return () => {};
  }, [prepare]);
}

/** After sending, wait for drawing, measurement and positioning to commit together. */
export function useWorkbenchSendingProgress(sending: boolean, destination: SendDestination = 'server') {
  const report = useContext(SendingContext);
  useLayoutEffect(() => { report(sending, destination); }, [report, sending, destination]);
  const prepare = useCallback(() => {
    // Commit the lightweight boundary first, before copying or rendering the
    // workbench. Cross a paint so even synchronous command preparation is covered.
    flushSync(() => report(true, destination));
    return new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  }, [report, destination]);
  return { prepare, finish: () => report(false, destination) };
}
