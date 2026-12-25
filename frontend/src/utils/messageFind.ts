import { isCardMessage, type DemoMessage } from './modelBridge';
import { getMessageCardContent } from './messageDisplay';
import { publicPostSource, sourceMessageLabel } from './publicPostSource';

export type FindEntry = { id: string; by: string; number: string; text: string; folded: string; identity: string };
export type FindHit = { entry: FindEntry; index: number };
export const compactPhrase = (s: string) => s.replace(/\s+/gu, ' ').trim();

// Index the locally visible message model, not the mounted DOM. A collapsed
// thread or a virtualized list can have thousands of unmounted cards.
// Do not stringify metadata, hidden references or attachment payloads.
export function indexDiscussion(messages: readonly DemoMessage[]): FindEntry[] {
  const result: FindEntry[] = [];
  for (const message of messages) {
    if (message.restricted || message.readerPreview || !isCardMessage(message) ||
        message.kind === 'join' || message.kind === 'round' || message.kind === 'round_result') continue;
    const origin = publicPostSource(message);
    const by = compactPhrase(origin?.author ?? sourceMessageLabel(message)?.author ?? message.author ?? '');
    const number = String(origin?.position ?? message.sequence ?? '');
    const parts = message.parts?.flatMap(part => part.type === 'text' ? [part.text] :
      part.type === 'code' ? [part.source] : part.type === 'web' && part.excerpt ? [part.excerpt] : []) ?? [];
    const text = compactPhrase(parts.length ? parts.join('\n') : getMessageCardContent(message));
    if (!text && !by) continue;
    result.push({ id: message.id, by, number, text, folded: text.toLowerCase(),
      identity: ('@' + by).toLowerCase() });
  }
  return result;
}

export function findMessages(entries: readonly FindEntry[], term: string): FindHit[] {
  const query = compactPhrase(term).toLowerCase();
  if (!query) return [];
  const hits: FindHit[] = [];
  const number = /^#?0*[1-9]\d*$/.test(query) ? query.replace(/^#?0*/, '') : '';
  for (const entry of entries) {
    const index = entry.folded.indexOf(query);
    if (query.startsWith('#') && number) {
      if (entry.number === number) hits.push({ entry, index });
    } else if (index >= 0 || entry.identity.includes(query) || entry.id.toLowerCase() === query || (number && entry.number === number)) {
      hits.push({ entry, index });
    }
  }
  return hits;
}

export function resultExcerpt({ entry, index }: FindHit, term: string) {
  const length = compactPhrase(term).length;
  const start = Math.max(0, index - 42);
  const end = Math.min(entry.text.length, Math.max(start + 104, index + length + 42));
  return {
    before: (start > 0 ? '…' : '') + entry.text.slice(start, index < 0 ? end : index),
    match: index < 0 ? '' : entry.text.slice(index, index + length),
    after: (index < 0 ? '' : entry.text.slice(index + length, end)) + (end < entry.text.length ? '…' : ''),
  };
}

const name = 'gonglun-message-find';
export function clearFindHighlight() {
  if (typeof CSS !== 'undefined' && CSS.highlights) CSS.highlights.delete(name);
}

// CSS highlights leave annotation ranges, the clipboard, and the user's
// own text selection untouched. Only scan a single located message.
export function highlightMessage(panel: HTMLElement | null, id: string, term: string) {
  clearFindHighlight();
  if (!panel || !term || typeof CSS === 'undefined' || !CSS.escape) return;
  const container = panel.querySelector<HTMLElement>('.themed-message[data-msgid="' + CSS.escape(id) + '"]');
  if (!container) return;
  const ranges: Range[] = [];
  const needle = compactPhrase(term).toLowerCase();
  if (!needle) return;
  for (const body of container.querySelectorAll<HTMLElement>('.message-card-body')) {
    if (body.closest('[data-msgid]') !== container) continue;
    const nodes: Text[] = [], offsets: number[] = [];
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    let raw = '';
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      offsets.push(raw.length);
      nodes.push(n as Text);
      raw += n.nodeValue ?? '';
    }
    const starts: number[] = [], ends: number[] = [];
    let folded = '';
    for (let i = 0; i < raw.length;) {
      const start = i;
      const whitespace = /\s/u.test(raw[i]);
      const length = (raw.codePointAt(i) ?? 0) > 0xffff ? 2 : 1;
      i += length;
      if (whitespace) while (i < raw.length && /\s/u.test(raw[i])) i++;
      const token = whitespace ? ' ' : raw.slice(start, i).toLowerCase();
      folded += token;
      for (let j = 0; j < token.length; j++) { starts.push(start); ends.push(i); }
    }
    let n = 0;
    for (let at = folded.indexOf(needle); at >= 0 && ranges.length < 100; at = folded.indexOf(needle, at + needle.length)) {
      const start = starts[at], end = ends[at + needle.length - 1];
      while (n + 1 < offsets.length && offsets[n + 1] <= start) n++;
      const range = document.createRange();
      range.setStart(nodes[n], start - offsets[n]);
      while (n + 1 < offsets.length && offsets[n + 1] < end) n++;
      range.setEnd(nodes[n], end - offsets[n]);
      ranges.push(range);
    }
  }
  if (ranges.length && CSS.highlights && typeof Highlight !== 'undefined') CSS.highlights.set(name, new Highlight(...ranges));
  const rect = ranges[0]?.getBoundingClientRect?.();
  const viewport = panel.getBoundingClientRect();
  if (rect && (rect.top < viewport.top || rect.bottom > viewport.bottom)) {
    const scale = panel.offsetHeight ? viewport.height / panel.offsetHeight : 1;
    panel.scrollTop += (rect.top - viewport.top - viewport.height * .35) / (scale || 1);
  }
}
