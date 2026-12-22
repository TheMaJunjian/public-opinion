import { translate } from '../../i18n/messages';
import type { TextRange } from '../../utils/partSelection';

export type Mark = { number: number; range: TextRange };
export type Draft = { text: string; marks: Mark[]; notice?: string };
export type PublishedDraft = Draft & {
  source: { messageId: string; revision: number; partId: string };
  hasCorrections: boolean;
};
export const emptyDraft = (): Draft => ({ text: '', marks: [] });

export function trimRange(text: string, range?: TextRange) {
  if (!range) return;
  const raw = text.slice(range.start, range.end);
  if (!raw.trim() || /^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(raw)) return;
  return { start: range.start + raw.length - raw.trimStart().length, end: range.start + raw.trimEnd().length };
}

/** Only the user chooses to split. Background text remains in the publication. */
export function splitQuestions(text: string, by: 'line' | 'punctuation') {
  const ranges: TextRange[] = [];
  const pattern = by === 'line' ? /[^\r\n]+/g : /[^?？\r\n]+[?？]*/g;
  for (const match of text.matchAll(pattern)) {
    if (by === 'punctuation' && !/[?？]$/.test(match[0])) continue;
    const range = trimRange(text, { start: match.index!, end: match.index! + match[0].length });
    if (range) ranges.push(range);
  }
  return ranges;
}

export function inReadingOrder(ranges: TextRange[]) {
  return [...ranges].sort((a, b) => a.start - b.start).map((range, i) => ({ range, number: i + 1 }));
}

/** Keep untouched spans before and after an edit. Never search for the same
 * words elsewhere or silently move a selection onto replacement text. */
export function editDraft(draft: Draft, text: string, renumber = false): Draft {
  const old = draft.text;
  if (old === text) return draft;
  if (!draft.marks.length) return { text, marks: [], notice: draft.notice };
  let prefix = 0, suffix = 0;
  const min = Math.min(old.length, text.length);
  while (prefix < min && old[prefix] === text[prefix]) prefix++;
  while (suffix < min - prefix && old[old.length - suffix - 1] === text[text.length - suffix - 1]) suffix++;
  const delta = text.length - old.length;
  const kept = draft.marks.flatMap(mark => {
    const { start, end } = mark.range;
    if (end <= prefix) return [mark];
    if (start >= old.length - suffix) return [{ ...mark, range: { start: start + delta, end: end + delta } }];
    return [];
  });
  const notice = kept.length < draft.marks.length ? translate('已取消改动处的片段标注，请重新核对。') : draft.notice;
  return { text, marks: renumber ? inReadingOrder(kept.map(m => m.range)) : kept, notice };
}

/** Publish exactly one trimmed message. A nested selection in an existing
 * message is already relative to its chosen range and needs its absolute base. */
export function publicationMarks(draft: Draft, sourceStart?: number): Mark[] {
  const shift = sourceStart ?? draft.text.trimStart().length - draft.text.length;
  return draft.marks.map(({ number, range }) => ({
    number, range: { start: range.start + shift, end: range.end + shift },
  }));
}

export function composeAnswers(fields: Record<number, string>): Draft {
  const draft = emptyDraft();
  for (const [key, value] of Object.entries(fields)) {
    const body = value.trim();
    if (!body) continue;
    if (draft.text) draft.text += '\n\n';
    draft.text += '第 ' + key + ' 问\n';
    const start = draft.text.length;
    draft.text += body;
    draft.marks.push({ number: Number(key), range: { start, end: draft.text.length } });
  }
  return draft;
}
