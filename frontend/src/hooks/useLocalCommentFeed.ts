import { useErrorNotice } from '../i18n/useTranslation';
import { systemLabel, translate } from '../i18n/messages';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { LocalInputBusy, type LocalDocumentChange } from '../context/LocalDocumentHost';
import type { ExportData } from '../api/client';
import { appendLocalComments, hasLocalCommentMatcher, isPlainLocalFile, parseCommentLines, pendingComments,
  type HostPlacement, type CommentLine } from '../utils/localCommentFeed';
import { type DecisionEdit, activeText, canTakeDown, reviseLocalComment, takeDownComment } from '../utils/localCommentReview';
import { LocalDiscussion } from '../utils/localDiscussion';
import { blobBytes } from '../utils/streamJsonArchive';

type Options = {
  source: ExportData | null;
  selectionId?: string;
  locate: (messageId:string) => void;
  host: () => {name:string;title?:string};
  hostBusy: () => boolean;
  publish: (next: ExportData) => Promise<void>;
};
type Picker = (options: { multiple: false; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<FileSystemFileHandle[]>;
const getPicker = (owner:Window=window) => (owner as Window & { showOpenFilePicker?: Picker }).showOpenFilePicker;
export type HostReader = {
  owner: Window;
  automatic: () => boolean;
  held: (id:string) => boolean;
  room: () => number;
  receive: (fresh:CommentLine[],blocked:ReadonlySet<string>) => void;
};

const decoder = new TextDecoder('utf-8', { fatal: true });
const slice = (file: File, start: number, end: number) => blobBytes(file.slice(start, end));
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Advance only after the entire batch and its deduplication keys are saved.
 * The writer can finish a split UTF-8 code point on its next append. */
export async function readCommentChunk(file: File, offset: number, previous: Uint8Array, line: number, room=128) {
  if (file.size > 16 * 1024 * 1024) throw new Error(translate('弹幕文件超过 16 MiB，请分场保存。'));
  if (file.size < offset || (previous.length && !same(await slice(file, offset - previous.length, offset), previous)))
    throw new Error(translate('文件被截断或覆盖，已停止跟读。'));
  if (file.size === offset) return;
  const bytes = await slice(file, offset, offset + 65536);
  let end = 0, count = 0, pending = 0, paused = false;
  const entries: ReturnType<typeof parseCommentLines> = [];
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== 10) continue;
    const text=decoder.decode(bytes.subarray(end,i));
    const events=parseCommentLines([text],line+count,/\.jsonl$/i.test(file.name));
    const incoming=events.filter(e=>!e.action).length;
    // One line can contain many comments. Keep each envelope intact and
    // resume at its original byte position when the host has freed space.
    if(pending+incoming>Math.min(128,room)){paused=!count;break;}
    entries.push(...events);
    pending+=incoming;
    end=i+1;
    if (++count===40) break;
  }
  if (!end && !paused) {
    if (bytes.length > 32768) throw new Error(translate('一行弹幕过长，请检查第 {0} 行。', line));
    return;
  }
  return { entries, offset: offset + end, line: line + count, guard: paused ? previous : bytes.slice(Math.max(0, end - 512), end), paused };
}

export function useLocalCommentFeed(options: Options) {
  const allowed = !!options.source && isPlainLocalFile(options.source);
  const latest = useRef(options);
  const current = useRef<AbortController>();
  const writing = useRef(false);
  const [active, setActive] = useState(false);
  const [report, setReport] = useState('');
  const [queueFull, setQueueFull] = useState(false);
  const [error, setError] = useErrorNotice();
  const [ranked, setRanked] = useState(false);
  const [useModel, setUseModel] = useState(hasLocalCommentMatcher);
  const [countStances, setCountStances] = useState(true);
  const [allowClarifications, setAllowClarifications] = useState(true);
  const [repairs, setRepairs] = useState(0);
  const [hosting, setHosting] = useState(false);
  useLayoutEffect(() => { latest.current = options; });
  // Retained workbenches disconnect layout effects when parked.
  useLayoutEffect(() => {
    setActive(false); setHosting(false);
    return () => { current.current?.abort(); current.current = undefined; };
  }, [allowed]);
  const change = useCallback<LocalDocumentChange>(async transform => {
    const { source, hostBusy, publish } = latest.current;
    if (!source || !isPlainLocalFile(source)) throw new Error(translate('只能跟读到普通本地讨论。'));
    if (hostBusy() || writing.current) throw new LocalInputBusy(translate('正在保存，请稍后重试。'));
    writing.current = true;
    try {
      const next = await transform(source);
      if (latest.current.source !== source || latest.current.hostBusy()) throw new LocalInputBusy(translate('讨论内容已更新，请重试。'));
      if (next !== source) await publish(next);
    } finally { writing.current = false; }
  }, []);
  if (!allowed) return;
  const revise = (edit: DecisionEdit,restoreCount?: boolean) => change(source=>
    reviseLocalComment(source,edit,{countStances:countStances && restoreCount !== false}));
  async function place(line: CommentLine, placement: HostPlacement) {
    let note = '';
    await change(async source=>{
      const result=await appendLocalComments(source,[line],{placement,countStances});
      note = result.skipped ? translate('这条弹幕已经处理过了。') : result.uncounted ? translate('已上屏，保留观点但不增加票数。')
        : placement.intent === '独立发言' ? translate('已作为独立发言上屏。') : translate('已上屏 · ')+systemLabel(placement.intent);
      return result.data;
    });
    return note;
  }
  const remove = (id:string) => change(source=>takeDownComment(source,id));
  const reply = async (targetId:string,content:string) => {
    let posted='';
    await change(async source=>{
      const speaker = latest.current.host();
      if (!speaker.name.trim()) throw new Error(translate('请先在公论主窗口填写本地发言人。'));
      if (!content.trim() || content.length>1024) throw new Error(translate('请输入不超过 1024 个字符的内容。'));
      if (targetId && !source.messages.some(m=>m.id === targetId && activeText(m)))
        throw new Error(translate('原发言已下屏，请重新选择回复对象。'));
      const draft = new LocalDiscussion(source,speaker.name,speaker.title);
      const message = await draft.createMessage('root',{content:content.trim()});
      if (targetId) await draft.createRelation('root',{relationType:'REPLY',sourceMessageId:message.id,
        targetRefs:[{kind:'message',messageId:targetId}]});
      let next=source;
      await draft.commit(async value=>{next=value;});
      posted=message.id;
      return next;
    });
    return posted;
  };
  const chosen = options.selectionId && options.source?.messages.find(row=>row.id===options.selectionId);
  const takeDown = chosen && chosen.kind === 'TEXT' && canTakeDown(chosen) ? async () => {
    try {await change(source=>takeDownComment(source,chosen.id));}
    catch (cause) {setError(cause instanceof Error ? cause : '下屏失败，请稍后重试。');}
  } : undefined;
  function stop() {
    current.current?.abort();
    current.current = undefined;
    setActive(false); setHosting(false);
  }
  async function connect(panel?:HostReader) {
    const picker = getPicker(panel?.owner);
    if (!picker || current.current) return;
    const controller = new AbortController(), signal = controller.signal;
    current.current = controller;
    let timer: ReturnType<typeof setTimeout>, offset = 0, line = 1, total = 0, skipped = 0, uncounted = 0, linked = 0;
    let previous: Uint8Array = new Uint8Array();
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    setError(''); setReport(''); setQueueFull(false); setRepairs(0);
    let revised = 0, removed = 0, modelFailed = false;
    const withdrawn = new Set<string>();
    const fail = (cause: unknown) => {
      if (signal.aborted) return;
      stop();
      if (!(cause instanceof DOMException && cause.name === 'AbortError'))
        setError(cause instanceof Error ? cause : '跟读失败，请检查文件权限。');
    };
    try {
      const [handle] = await picker.call(panel?.owner ?? window, { multiple: false, types: [
        { description: translate('已审核的弹幕，每行一条'), accept: { 'text/plain': ['.jsonl', '.txt'] } },
      ] });
      if (signal.aborted) return;
      if (!handle || !/\.(jsonl|txt)$/i.test(handle.name)) throw new Error(translate('请选择 TXT 或 JSONL 文件。'));
      setHosting(!!panel); setActive(true); setReport(translate('等待完整的第一行，文件需以换行结束。'));
      const poll = async () => {
        if (signal.aborted) return;
        try {
          if (panel?.owner.closed) {stop();return;}
          if (document.hidden || latest.current.hostBusy() || writing.current) return;
          const automatic = panel ? panel.automatic() : true;
          const batch = await readCommentChunk(await handle.getFile(), offset, previous, line, automatic ? 128 : panel?.room());
          if (!batch || signal.aborted) return;
          setQueueFull(!!batch.paused);
          if (batch.paused) return;
          const source = latest.current.source;
          if (!source || latest.current.hostBusy()) return;
          const publishable = batch.entries.filter(e=>e.action==='remove' || automatic && !panel?.held(e.id));
          const result = await appendLocalComments(source,publishable, {
            signal, literal:!!panel, matchTopics:automatic && (panel ? hasLocalCommentMatcher() : useModel), countStances, allowClarifications, withdrawn,
          });
          const pending = automatic ? [] : await pendingComments(result.data,batch.entries);
          if (panel && (panel.owner.closed || automatic !== panel.automatic() || !automatic && pending.length>panel.room())) return;
          if (signal.aborted || writing.current || latest.current.source !== source || latest.current.hostBusy()) return;
          if (result.data !== source) {
            writing.current = true;
            // Once native persistence begins, let it publish the same revision
            // it saves. Stopping cancels reads and inference, never half a save.
            try { await latest.current.publish(result.data); }
            finally { writing.current = false; }
          }
          if (signal.aborted) return;
          panel?.receive(pending,withdrawn);
          offset = batch.offset; line = batch.line; previous = batch.guard;
          total += result.added; skipped += result.skipped; uncounted += result.uncounted; linked += result.linked;
          revised += result.revised;
          removed += result.removed;
          modelFailed ||= result.failed;
          setRepairs(revised);
          const progress = automatic
            ? translate('已读至第 {0} 行，新增 {1} 条，跳过重复 {2} 条，未计票 {3} 条。', line - 1, total, skipped, uncounted)
            : translate('已读至第 {0} 行。', line - 1);
          setReport(progress
            + (automatic && (useModel || panel) ? translate('AI 关联 {0} 条，自动修正 {1} 条。', linked, revised) : '')
            + (removed ? translate('已下屏 {0} 条。', removed) : '')
            + (modelFailed ? translate('部分弹幕未能调用本地模型，已保留原话。') : ''));
        } catch (error) { fail(error); }
        finally { if (!signal.aborted) timer = setTimeout(poll, 650); }
      };
      void poll();
    } catch (error) { fail(error); }
  }
  return { available: !!getPicker(), active, writing, queueFull, report: queueFull ? translate('待选区空间不足，已暂停读取，后续撤回也会延迟。处理部分弹幕后自动继续。') : report, error, connect:()=>connect(), connectHost:connect, hosting, stop, ranked, setRanked,
    modelAvailable:hasLocalCommentMatcher(), useModel, setUseModel, countStances, setCountStances,
    allowClarifications, setAllowClarifications, change, revise, takeDown, remove, place, reply, locate:options.locate, host:options.host, repairs, selectionId:options.selectionId };
}
