import { translate } from '../i18n/messages';
import { invitationLimits, type DiscussionPage, type InvitationView } from '@gonglun/core';
import type { DemoMessage, UnitSelection } from './modelBridge';
import type { TextRange } from './partSelection';
import { invitePath } from './discussionRoutes';

type Selection = { revision: number; partId: string; range?: TextRange; items: TextRange[] };
const encode = ({ start, end }: TextRange) => start + '-' + end;

/** A new tab gets public addresses only. Never put the selected text, an
 * unpublished draft, a session identifier or a workbench perspective in a URL. */
function selectionPath(messageId: string, { revision, partId, range, items }: Selection) {
  return invitePath(messageId) + '&' + new URLSearchParams({
    revision: String(revision), part: partId, ...(range && { range: encode(range) }),
    ...(items.length && { items: items.map(encode).join(',') }),
  });
}

export function selectedInvitation(message: DemoMessage, units?: readonly UnitSelection[]) {
  const selected = units?.filter(u => u.messageId === message.id && u.selection.kind === 'text');
  if (!selected?.length) return;
  const refs = selected.map(u => u.reference);
  const revision = message.revision ?? 1, partId = refs[0]?.partId;
  const invalid = { path: invitePath(message.id) + '&reselect=1', label: translate('重新选段提问') };
  if (!partId || selected.length > invitationLimits.items || message.bodyVersion?.corrections.length ||
      refs.some(ref => !ref?.range || ref.messageId !== message.id || ref.revision !== revision || ref.partId !== partId ||
        ref.memberId || ref.path && (ref.path.length !== 1 || ref.path[0] !== 'text') ||
        ref.context && (!('version' in ref.context) || ref.context.version?.corrections.length))) return invalid;
  const ranges = refs.map(ref => ref!.range!).sort((a, b) => a.start - b.start);
  const one = ranges.length === 1;
  return {
    path: selectionPath(message.id, { revision, partId, range: one ? ranges[0] : undefined, items: one ? [] : ranges }),
    label: one ? translate('请回应选段') : translate('请回应这 {0} 问', ranges.length),
  };
}

export function repeatInvitationPath(row: InvitationView) {
  const { messageId, revision, range } = row.question.reference;
  const partId = row.items?.[0]?.question.partId ?? row.question.reference.partId;
  if (!partId || !range && !row.items?.length) return invitePath(messageId);
  return selectionPath(messageId, { revision, partId, range, items: row.items?.map(i => i.question.range) ?? [] });
}

export type InvitationSeed = { range?: TextRange; items: TextRange[] };
export function readInvitationSelection(message: DiscussionPage['message'], params: URLSearchParams):
  InvitationSeed | 'invalid' | undefined {
  if (params.has('reselect')) return 'invalid';
  if (!['range', 'items', 'part', 'revision'].some(key => params.has(key))) return;
  if (!message.textPartId || params.get('part') !== message.textPartId || params.get('revision') !== String(message.revision))
    return 'invalid';
  const text = message.content;
  function decode(value: string | null) {
    if (!value || !/^\d{1,8}-\d{1,8}$/.test(value)) return;
    const [start, end] = value.split('-').map(Number) as [number, number];
    const raw = text.slice(start, end);
    if (end > text.length || !raw.trim() || /^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(raw)) return;
    return { start, end };
  }
  const range = decode(params.get('range'));
  if (params.has('range') && !range) return 'invalid';
  const encoded = params.get('items')?.split(',') ?? [];
  if (encoded.length > invitationLimits.items || !range && !encoded.length) return 'invalid';
  const items: TextRange[] = [];
  let previousEnd = range?.start ?? 0;
  for (const part of encoded) {
    const selected = decode(part);
    if (!selected || selected.start < previousEnd || selected.end > (range?.end ?? text.length)) return 'invalid';
    items.push(selected);
    previousEnd = selected.end;
  }
  return { range, items };
}
