import type { DemoMessage } from './modelBridge';

export const publicPostPartId = 'gonglun-github-index-1';
export const sourceMessagePartId = 'gonglun-source-1';

/** Generic adapters supply text labels only. Unlike the built-in public
 * readers these cannot make a downloaded file open an arbitrary URL. */
export function sourceMessageLabel(message?: Pick<DemoMessage, 'parts' | 'restricted'> & { id?: string }) {
  if (message?.restricted || !/^gs:[a-f0-9]{64}$/.test(message?.id ?? '')) return;
  const part = message?.parts?.find(p => p.id === sourceMessagePartId);
  if (part?.type !== 'data' || !part.value || typeof part.value !== 'object' || Array.isArray(part.value)) return;
  const {source, author, anchor} = part.value;
  if (typeof source !== 'string' || typeof author !== 'string' || typeof anchor !== 'string') return;
  return { source:source.slice(0, 300), author:author.slice(0, 120), anchor:anchor.slice(0, 200) };
}

/** A downloaded file is untrusted. Only the exact numeric discussion paths
 * and anchors emitted by the adapter may become clickable. No HTML or fetch. */
export function publicPostSource(message?: Pick<DemoMessage, 'parts' | 'restricted'> & { id?: string }) {
  if (!message?.id || message.restricted) return;
  const part = message.parts?.find(p => p.id === publicPostPartId);
  if (part?.type !== 'data' || !part.value || typeof part.value !== 'object' || Array.isArray(part.value)) return;
  const v = part.value, { url, anchor, source, author, position } = v;
  if (typeof url !== 'string' || typeof source !== 'string' || typeof anchor !== 'string' || typeof author !== 'string'
    || !url.endsWith('#' + anchor) || !Number.isSafeInteger(position) || typeof position !== 'number' || position < 1) return;
  const page = url.slice(0, -anchor.length - 1);
  if (source.replace(/#gonglun-section-[1-9]\d*$/, '') !== page.toLowerCase()) return;
  const github = /^https:\/\/github\.com\/[a-zA-Z0-9-]{1,39}\/(?!\.{1,2}\/)[\w.-]{1,100}\/(?:issues|discussions|pull)\/[1-9]\d{0,14}$/.test(page)
    && /^(?:discussioncomment-|discussion-|issuecomment-|issue-|pullrequestreview-|discussion_r)\d{1,17}$/.test(anchor) && message.id.startsWith('gh:');
  const hn = /^https:\/\/news\.ycombinator\.com\/item\?id=\d{1,14}$/.test(page)
    && /^\d{1,14}$/.test(anchor) && message.id === 'hn:' + anchor;
  if (!github && !hn) return;
  return { url, anchor, author: author.slice(0, 120), position, mediaOnly: v.mediaOnly === true, viaList: v.viaList === true,
    contextOnly: v.contextOnly === true, outsideParent: v.outsideParent === true };
}
