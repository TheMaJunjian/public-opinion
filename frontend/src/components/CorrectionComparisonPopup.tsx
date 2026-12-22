import { getLocale } from '../i18n/messages';
import { useTranslation } from '../i18n/useTranslation';
import { useContext, useRef, useState, type ReactNode, type RefObject } from 'react';
import {type BodyVersion} from '@gonglun/core';
import { computeCorrectionVersions, resolveCorrectionContent, type DemoEdge, type DemoMessage, type RelationType, type CorrectionVersion } from '../utils/modelBridge';
import { relationDisplayName } from '../i18n/relations';
import { computeCharDiff, renderDiffParts, type DiffPart } from './CharDiffText';
import PopupOverlay from './PopupOverlay';
import PromptModal from './PromptModal';
import { DIALOG_BACKDROP, dialogStyles } from './dialogStyles';
import CorrectionTextComparison from './CorrectionTextComparison';
import ComparisonScrollSync from './ComparisonScrollSync';
import {ComparisonReadingContext} from './ComparisonReadingContext';
import {comparisonReadingMark,isComparisonRead} from '../pages/workbench/model/comparisonReading';
import {displayedBodyVersion} from '../utils/bodyVersions';

export function CurrentBodyComparison({before,after,version,basis,onClose}:{before:string;after:string;version?:BodyVersion;basis?:string;onClose:()=>void}) {
  const t = useTranslation();
  const context=useContext(ComparisonReadingContext),[snapshot]=useState(()=>({before,after,version,
    basis:basis??(version?context?.basisFor(version.messageId):undefined)??'',influences:version?context?.influencesFor(version)??[]:[]}));
  const [busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),saving=useRef(false);
  const confirm=async()=>{
    if(saving.current)return;
    saving.current=true;setBusy(true);setError(null);
    try{
      if(snapshot.version&&context?.onMarkRead){
        const marks=[...(!isComparisonRead(context.marks,snapshot.version,snapshot.before,snapshot.after,snapshot.basis)
          ?[comparisonReadingMark(snapshot.version,snapshot.before,snapshot.after,snapshot.basis)]:[]),...snapshot.influences];
        if(marks.length)await context.onMarkRead(marks);
      }
      onClose();
    }catch(reason){setError(reason instanceof Error?reason.message:t('对比已阅保存失败，请重试'));}
    finally{saving.current=false;setBusy(false);}
  };
  return <PromptModal open title={t('原文与当前版本正文对比')} confirmText={busy?t('保存中…'):t('已阅')} confirmDisabled={busy} onConfirm={()=>void confirm()} onCancel={onClose}
    lockScroll={false} zIndex={10100} dialogProps={{style:{width:'min(700px, 100%)'}}} message={<>
      <CorrectionTextComparison before={snapshot.before} after={snapshot.after} beforeLabel={t('原文')} afterLabel={t('当前版本正文')}/>
      <div style={{color:'var(--ink-94a3b8)',fontSize:11,marginTop:8}}>{t('确认本次对比及对应的更正影响已阅；消息正文仍需单独确认。')}</div>
      {error&&<div role="alert" style={{color:'var(--ink-fca5a5)',fontSize:11,marginTop:6}}>{error}</div>}
    </>}/>;
}

type ComparisonPopupState = {
  relMsgId: string;
  x: number;
  y: number;
  compareCurrent?:boolean;
};

type Props = {
  popup: ComparisonPopupState;
  messages: DemoMessage[];
  edges: DemoEdge[];
  invalidCorrectionIds?: Set<string>;
  onClose: () => void;
  isSending?: boolean;
  displayedBodies?:ReadonlyMap<string,{current?:CorrectionVersion}>;
  reversePreview?: {
    correctionKind?: 'TEXT' | 'MEANING';
    before: string;
    after: string;
    onConfirm: () => void | Promise<void>;
  };
};

export default function CorrectionComparisonPopup({ popup, messages, edges, invalidCorrectionIds = new Set(), onClose, isSending = false, reversePreview, displayedBodies }: Props) {
  const t = useTranslation();
  const contentRef = useRef<HTMLDivElement>(null);
  const msgMap = new Map(messages.map(m => [m.id, m]));
  const relEdges = edges.filter(e => e.relationMessageId === popup.relMsgId);
  const sourceMsg = relEdges[0] && !relEdges[0].from.messageId.startsWith('anon:')
    ? msgMap.get(relEdges[0].from.messageId) : null;
  const targetMids = Array.from(new Set(relEdges.map(e => e.to.messageId)));
  const targetMsgs = targetMids.map(id => msgMap.get(id)).filter((m): m is DemoMessage => m != null);
  const relType = relEdges[0]?.relationType ?? '';

  if(popup.compareCurrent&&targetMsgs[0])return <CurrentBodyComparison key={popup.relMsgId} onClose={onClose}
    version={displayedBodyVersion(targetMsgs[0],displayedBodies?.get(targetMsgs[0].id)?.current)}
    before={targetMsgs[0].content} after={displayedBodies?.get(targetMsgs[0].id)?.current?.content??targetMsgs[0].content}/>;

  if (reversePreview) {
    return (
      <PromptModal open title={t('✏ 更正预览')} confirmText={isSending ? t('发送中…') : t('确认发送更正')}
        confirmDisabled={isSending} onConfirm={() => void reversePreview.onConfirm()} onCancel={onClose}
        lockScroll={false} dialogProps={{ style: { width: 'min(700px, 100%)' } }} message={
          <CorrectionTextComparison before={reversePreview.before} after={reversePreview.after}
            status={t('附加关系：{0}。发送后其他用户即可查看，并按本人立场及公共统计决定正文显示。', t('修正文字'))} />
        } />
    );
  }

  if (relType === 'correct' && targetMsgs.length > 0) {
    const origMsg = targetMsgs[0];
    const payload = msgMap.get(popup.relMsgId)?.relationPayload;
    if (payload?.correctionKind === 'WIDTH') return <PromptModal open title={t('更正 · 宽度调整')} onConfirm={onClose} confirmText={t('关闭')} onCancel={onClose}
      message={t('目标消息：{0}；消息卡宽度：{1} px。ID 所需的最小宽度会自动保留，正文保持不变。', origMsg.id, payload.correctionWidth)} />;
    if (typeof payload?.correctionBeforeContent === 'string' && typeof payload.correctionAfterContent === 'string') {
      const active = !invalidCorrectionIds.has(popup.relMsgId);
      return <ComparisonDialog contentRef={contentRef} title={t('✏ 更正对比')} onClose={onClose}>
          <CorrectionTextComparison before={payload.correctionBeforeContent} after={payload.correctionAfterContent}
            status={t('附加关系：{0} · {1}。以下展示更正前后全文；消息卡按本人立场及公共统计显示有效正文。', t('修正文字'), active ? t('当前对你有效') : t('当前对你无效'))} />
      </ComparisonDialog>;
    }
    const selectedVersion = computeCorrectionVersions(messages, edges, invalidCorrectionIds)
      .get(origMsg.id)?.versions.find(version => version.correctionId === popup.relMsgId);
    const beforeContent = origMsg.content;

    if (selectedVersion) {
      const versionState = computeCorrectionVersions(messages, edges, invalidCorrectionIds).get(origMsg.id);
      const effectiveVersions = new Map<string, typeof selectedVersion>();
      for (const version of versionState?.versions ?? []) {
        if (version.valid || version.correctionId === selectedVersion.correctionId) {
          const fieldKey = version.selection?.kind === 'text'
            ? `text:${version.selection.start}:${version.selection.len}`
            : `whole:${beforeContent.length}`;
          effectiveVersions.set(fieldKey, version);
        }
      }
      effectiveVersions.set(
        selectedVersion.selection?.kind === 'text'
          ? `text:${selectedVersion.selection.start}:${selectedVersion.selection.len}`
          : `whole:${beforeContent.length}`,
        selectedVersion,
      );
      const changes = Array.from(effectiveVersions.values()).map(version => {
        const selection = version.selection;
        if (selection?.kind !== 'text') {
          return { version, start: 0, end: beforeContent.length, replacement: version.content };
        }
        const start = Math.max(0, Math.min(selection.start, beforeContent.length));
        const end = Math.max(start, Math.min(start + selection.len, beforeContent.length));
        const suffix = beforeContent.slice(end);
        const prefix = beforeContent.slice(0, start);
        const replacement = version.content.startsWith(prefix) && version.content.endsWith(suffix)
          ? version.content.slice(start, version.content.length - suffix.length || undefined)
          : version.content.slice(start, start + selection.len);
        return { version, start, end, replacement };
      }).sort((left, right) => left.start - right.start);
      let offset = 0;
      const positionedChanges = changes.map(change => {
        const positioned = { ...change, afterStart: change.start + offset };
        offset += change.replacement.length - (change.end - change.start);
        return positioned;
      });
      let afterContent = beforeContent;
      for (const change of [...positionedChanges].sort((left, right) => right.start - left.start)) {
        afterContent = afterContent.slice(0, change.start) + change.replacement + afterContent.slice(change.end);
      }
      const renderHighlightedContent = (content: string, side: 'before' | 'after') => {
        const parts: Array<{ text: string; color?: string; change?: 'current' | 'other' }> = [];
        let cursor = 0;
        for (const change of positionedChanges) {
          const isCurrent = change.version.correctionId === selectedVersion.correctionId;
          const color = isCurrent
            ? side === 'before' ? 'var(--ink-ff6b6b)' : 'var(--ink-4ade80)'
            : 'var(--ink-fbbf24)';
          const text = side === 'before'
            ? beforeContent.slice(change.start, change.end)
            : change.replacement;
          const position = side === 'before' ? change.start : change.afterStart;
          if (position > cursor) parts.push({ text: content.slice(cursor, position) });
          if (text) parts.push({ text, color, change: isCurrent ? 'current' : 'other' });
          cursor = side === 'before' ? change.end : position + text.length;
        }
        if (cursor < content.length) parts.push({ text: content.slice(cursor) });
        return parts.map((part, index) => (
          <span key={index} data-comparison-change={part.change} style={part.color ? {
            background: `color-mix(in srgb, ${part.color} 10%, transparent)`,
            color: part.color,
            borderRadius: 2,
            outline: `1px solid color-mix(in srgb, ${part.color} 60%, transparent)`,
          } : undefined}>{part.text}</span>
        ));
      };
      return (
        <ComparisonDialog contentRef={contentRef} title={t('✏ 更正对比')} onClose={onClose}>
            <div data-comparison-status="true" style={{ fontSize: 11, color: 'var(--ink-fbbf24)', marginBottom: 8 }}>{t('附加关系：{0} · {1}。以下展示更正前后全文；消息卡按本人立场及公共统计显示有效正文。', t('修正文字'), selectedVersion.valid ? t('当前对你有效') : t('当前对你无效'))}</div>
            <div data-comparison-grid="true" style={{ display: 'flex', gap: 10 }}>
              <MessageDiffColumn side="before" title={t('原文')} message={{ ...origMsg, content: beforeContent }} isCorrected={false} border="var(--line-554)" background="var(--surface-211e14)">
                {renderHighlightedContent(beforeContent, 'before')}
              </MessageDiffColumn>
              <MessageDiffColumn side="after" title={t('更正影响预览')} message={{ ...origMsg, content: afterContent }} border="var(--line-255)" background="var(--surface-14201e)">
                {renderHighlightedContent(afterContent, 'after')}
              </MessageDiffColumn>
            </div>
        </ComparisonDialog>
      );
    }

    if (origMsg.kind === 'relation') {
      const oldRelEdges = edges.filter(e => e.relationMessageId === origMsg.id);
      const newRelEdges = sourceMsg
        ? edges.filter(e => e.relationMessageId === sourceMsg.id && e.relationType !== 'correct')
        : [];
      const oldType = oldRelEdges[0]?.relationType ?? '';
      const newType = newRelEdges[0]?.relationType ?? '';
      const oldTypeName = relationDisplayName(oldType as RelationType);
      const newTypeName = newType ? relationDisplayName(newType as RelationType) : '';
      const oldSrcRaw = oldRelEdges[0]?.from.messageId ?? '';
      const newSrcRaw = newRelEdges[0]?.from.messageId ?? '';
      const oldSrc = oldSrcRaw.startsWith('anon:') ? null : oldSrcRaw;
      const newSrc = newSrcRaw.startsWith('anon:') ? null : newSrcRaw;
      const oldTargetIds = Array.from(new Set(oldRelEdges.map(e => e.to.messageId)));
      const newTargetIds = Array.from(new Set(newRelEdges.map(e => e.to.messageId)));
      const oldTargetIdSet = new Set(oldTargetIds);
      const newTargetIdSet = new Set(newTargetIds);
      const removedTargetIds = oldTargetIds.filter(id => !newTargetIdSet.has(id));
      const addedTargetIds = newTargetIds.filter(id => !oldTargetIdSet.has(id));
      const messageValue = (id: string) => msgMap.get(id)?.content || id;
      const oldChanges = [
        oldType !== newType ? oldTypeName : '',
        oldSrc !== newSrc ? (oldSrc ? messageValue(oldSrc) : t('无来源')) : '',
        ...removedTargetIds.map(messageValue),
      ].filter(Boolean);
      const newChanges = [
        oldType !== newType ? newTypeName : '',
        oldSrc !== newSrc ? (newSrc ? messageValue(newSrc) : t('无来源')) : '',
        ...addedTargetIds.map(messageValue),
      ].filter(Boolean);
      return (
        <ComparisonDialog contentRef={contentRef} title={t('✏ 更正对比（关系消息）')} onClose={onClose}>
            <div data-comparison-grid="true" style={{ display: 'flex', gap: 10 }}>
              <div data-version-side="before" style={{ flex: 1, minWidth: 0, borderRadius: 6, border: '1px solid var(--line-554)', background: 'var(--surface-211e14)', padding: 10 }}>
                <div style={{ fontSize: 11, marginBottom: 6 }}>
                  <span style={{ fontWeight: 600 }}>{t('被替换内容')}</span>
                  <span style={{ color: 'var(--text-muted)', marginLeft: 6, fontSize: 10 }}>{origMsg.id}</span>
                </div>
                <div style={{ fontSize: 13, fontFamily: 'monospace', lineHeight: 1.8 }}>
                  <span data-comparison-change="current" style={{ color: 'var(--ink-ff9944)', fontWeight: 700 }}>{oldChanges.join('\n') || t('无可见变化')}</span>
                </div>
              </div>
              <div data-version-side="after" style={{ flex: 1, minWidth: 0, borderRadius: 6, border: '1px solid var(--line-255)', background: 'var(--surface-14201e)', padding: 10 }}>
                <div style={{ fontSize: 11, marginBottom: 6 }}>
                  <span style={{ fontWeight: 600 }}>{t('替换内容')}</span>
                  {sourceMsg && <span style={{ color: 'var(--text-muted)', marginLeft: 6, fontSize: 10 }}>{sourceMsg.id}</span>}
                </div>
                {sourceMsg && (
                  <div style={{ fontSize: 13, fontFamily: 'monospace', lineHeight: 1.8 }}>
                    <span data-comparison-change="current" style={{ color: 'var(--ink-44ddaa)', fontWeight: 700 }}>{newChanges.join('\n') || t('无可见变化')}</span>
                  </div>
                )}
              </div>
            </div>
        </ComparisonDialog>
      );
    }

    if (sourceMsg) {
      let origParts: DiffPart[];
      let nextParts: DiffPart[];
      const textEdge = relEdges.find(e => e.to.selection.kind === 'text');
      const textEdges = relEdges.filter(e => e.to.selection.kind === 'text');
      const hasWholeEdge = relEdges.some(e => e.to.selection.kind === 'whole');
      if (textEdge && textEdges.length === 1) {
        const sel = textEdge.to.selection as { kind: 'text'; start: number; len: number; text: string };
        const s = sel.start;
        const l = sel.len;
        const origLen = origMsg.content.length;
        const nextLen = sourceMsg.content.length;
        const insertedLen = nextLen - origLen + l;
        const prefixOk = s >= 0 && l >= 0 && insertedLen >= 0 && s + l <= origLen && s + insertedLen <= nextLen;
        const contentOk = prefixOk &&
          origMsg.content.slice(0, s) === sourceMsg.content.slice(0, s) &&
          origMsg.content.slice(s + l) === sourceMsg.content.slice(s + insertedLen);
        if (contentOk) {
          origParts = [];
          if (s > 0) origParts.push({ type: 'keep', text: origMsg.content.slice(0, s) });
          if (l > 0) origParts.push({ type: 'del', text: origMsg.content.slice(s, s + l) });
          if (s + l < origLen) origParts.push({ type: 'keep', text: origMsg.content.slice(s + l) });
          nextParts = [];
          if (s > 0) nextParts.push({ type: 'keep', text: sourceMsg.content.slice(0, s) });
          if (insertedLen > 0) nextParts.push({ type: 'ins', text: sourceMsg.content.slice(s, s + insertedLen) });
          if (s + insertedLen < nextLen) nextParts.push({ type: 'keep', text: sourceMsg.content.slice(s + insertedLen) });
        } else {
          ({ origParts, nextParts } = computeCharDiff(origMsg.content, sourceMsg.content));
        }
      } else if (hasWholeEdge && origMsg.content !== sourceMsg.content) {
        ({ origParts, nextParts } = computeCharDiff(origMsg.content, sourceMsg.content));
      } else {
        ({ origParts, nextParts } = computeCharDiff(origMsg.content, sourceMsg.content));
      }
      return (
        <ComparisonDialog contentRef={contentRef} title={t('✏ 更正对比')} onClose={onClose}>
            <div data-comparison-grid="true" style={{ display: 'flex', gap: 10 }}>
              <MessageDiffColumn side="before" title={t('原文')} message={origMsg} border="var(--line-554)" background="var(--surface-211e14)">
                {renderDiffParts(origParts, 'orig')}
              </MessageDiffColumn>
              <MessageDiffColumn side="after" title={t('更正后')} message={sourceMsg} border="var(--line-255)" background="var(--surface-14201e)">
                {renderDiffParts(nextParts, 'next')}
              </MessageDiffColumn>
            </div>
        </ComparisonDialog>
      );
    }
  }

  return (
    <ComparisonDialog contentRef={contentRef} title={t('{0}对比：{1}', relationDisplayName(relType), popup.relMsgId)} width={600} onClose={onClose}>
        <div style={{ display: 'flex', gap: 12, flexDirection: 'column' }}>
          {targetMsgs.map(tm => (
            <PlainMessageCard key={tm.id} side="before" title={t('原文')} message={tm} border="var(--line-554)" background="var(--surface-232018)" />
          ))}
          {sourceMsg && <PlainMessageCard side="after" title={t('更新')} message={sourceMsg} border="var(--line-255)" background="var(--surface-182028)" />}
        </div>
    </ComparisonDialog>
  );
}

const buttonStyle = dialogStyles.button;

export function getCorrectionBaseContent(
  target: DemoMessage,
  correctionId: string,
  messages: DemoMessage[],
  edges: DemoEdge[],
): string {
  const correctionVersions = computeCorrectionVersions(messages, edges);
  return correctionVersions.get(target.id)?.versions.find(version => version.correctionId === correctionId)?.baseContent
    ?? target.content;
}

export function rebuildCorrectionContent(
  originalContent: string,
  baseContent: string,
  rawCorrectionContent: string,
  selection: DemoEdge['to']['selection'] | undefined,
): string {
  return resolveCorrectionContent(originalContent, baseContent, rawCorrectionContent, selection);
}

function MessageDiffColumn(props: { side: 'before' | 'after'; title: string; message: DemoMessage; isCorrected?: boolean; border: string; background: string; children: ReactNode }) {
  const { side, title, message, isCorrected, border, background, children } = props;
  return (
    <div data-version-side={side} style={{ flex: 1, minWidth: 0, borderRadius: 6, border: `1px solid ${border}`, background, padding: 10 }}>
      <MessageMeta title={title} message={message} isCorrected={isCorrected} />
      <pre style={{ margin: 0, whiteSpace: 'pre-wrap', fontSize: 12, color: 'var(--text-primary)', fontFamily: 'monospace', lineHeight: 1.6 }}>
        {children}
      </pre>
    </div>
  );
}

function PlainMessageCard(props: { side: 'before' | 'after'; title: string; message: DemoMessage; border: string; background: string }) {
  const { side, title, message, border, background } = props;
  return (
    <div data-version-side={side} style={{ borderRadius: 6, border: `1px solid ${border}`, background, padding: 8 }}>
      <MessageMeta title={title} message={message} />
      <pre style={{ margin: 0, whiteSpace: 'pre-wrap', fontSize: 12, color: 'var(--text-primary)', fontFamily: 'monospace' }}>{message.content}</pre>
    </div>
  );
}

function MessageMeta({ title, message, isCorrected }: { title: string; message: DemoMessage; isCorrected?: boolean }) {
  const t = useTranslation();
  return (
    <div style={{ fontSize: 11, marginBottom: 6 }}>
      <span style={{ fontWeight: 600 }}>{title}</span>
      <span style={{ color: 'var(--text-muted)', marginLeft: 6, fontSize: 10 }}>{message.id}</span>
      <span style={{ marginLeft: 6 }}>{message.author}</span>
      {isCorrected && <span style={{ color: 'var(--ink-fbbf24)', fontWeight: 700, marginLeft: 6 }} title={t('此内容来自更正版本')}>{t('已被更正')}</span>}
      <span style={{ color: 'var(--text-secondary)', marginLeft: 6 }}>{new Date(message.createdAt).toLocaleString(getLocale())}</span>
    </div>
  );
}

export function computeReplacementDiff(
  original: string,
  corrected: string,
  selection: DemoEdge['to']['selection'] | undefined,
): { origParts: DiffPart[]; nextParts: DiffPart[] } {
  if (selection?.kind !== 'text') {
    return computeCharDiff(original, corrected);
  }

  const recordedStart = Math.max(0, Math.min(selection.start, original.length));
  const selectionMatches = original.slice(recordedStart, recordedStart + selection.len) === selection.text;
  const resolvedStart = selectionMatches ? recordedStart : original.indexOf(selection.text);
  const prefixEnd = resolvedStart >= 0 ? resolvedStart : recordedStart;
  const suffixStartOriginal = Math.max(prefixEnd, Math.min(prefixEnd + selection.len, original.length));
  const originalSuffix = original.slice(suffixStartOriginal);
  let suffixLength = 0;
  while (
    suffixLength < originalSuffix.length
    && suffixLength < corrected.length - prefixEnd
    && originalSuffix[originalSuffix.length - 1 - suffixLength]
      === corrected[corrected.length - 1 - suffixLength]
  ) {
    suffixLength++;
  }
  const suffixStartCorrected = corrected.length - suffixLength;
  const insertedLength = Math.max(0, suffixStartCorrected - prefixEnd);

  const origParts: DiffPart[] = [];
  const nextParts: DiffPart[] = [];
  if (prefixEnd > 0) {
    origParts.push({ type: 'keep', text: original.slice(0, prefixEnd) });
    nextParts.push({ type: 'keep', text: corrected.slice(0, prefixEnd) });
  }
  if (selection.len > 0) origParts.push({ type: 'del', text: original.slice(prefixEnd, suffixStartOriginal) });
  if (insertedLength > 0) nextParts.push({ type: 'ins', text: corrected.slice(prefixEnd, suffixStartCorrected) });
  if (suffixLength > 0) {
    origParts.push({ type: 'keep', text: original.slice(suffixStartOriginal) });
    nextParts.push({ type: 'keep', text: corrected.slice(suffixStartCorrected) });
  }
  return { origParts, nextParts };
}

function CloseRow({ onClose }: { onClose: () => void }) {
  const t = useTranslation();
  return (
    <div data-dialog-footer="true" style={{ ...dialogStyles.footer, margin: '16px -16px -16px' }}>
      <button data-shortcut-cancel="true" onClick={onClose} style={buttonStyle}>{t('关闭')}</button>
    </div>
  );
}

function ComparisonDialog({ contentRef, title, width = 700, onClose, children }: {
  contentRef: RefObject<HTMLDivElement>;
  title: string;
  width?: number;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useTranslation();
  return <PopupOverlay contentRef={contentRef} zIndex={200} background={DIALOG_BACKDROP} onClick={onClose}>
    <div ref={contentRef} role="dialog" aria-modal="true" aria-label={title} data-dialog-layout="scroll" className="correction-comparison-dialog"
      style={{ ...dialogStyles.panel, padding: 16, width: `min(${width}px, calc(100vw - 32px))`, maxHeight: 'calc(100% - 32px)',
        overflow: 'auto', position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)' }}
      onClick={event => event.stopPropagation()}>
      <div data-dialog-header="true" style={{ ...dialogStyles.header, margin: '-16px -16px 16px' }}>
        {title}
        <button type="button" data-dialog-close="true" aria-label={t('关闭{0}', title)} onClick={onClose} style={{ ...dialogStyles.button, display: 'none' }}>✕</button>
      </div>
      <ComparisonScrollSync>{({ controls, onScrollCapture }) => <>
        {controls}
        <div data-dialog-body="true" onScrollCapture={onScrollCapture} style={{ display: 'contents' }}>{children}</div>
      </>}</ComparisonScrollSync>
      <CloseRow onClose={onClose} />
    </div>
  </PopupOverlay>;
}
