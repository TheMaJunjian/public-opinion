import type { Reference } from '@gonglun/core';
import type { DemoMessage, UnitSelection } from './modelBridge';

export type TextRange = NonNullable<Reference['range']>;

/** Shared by graph selections and text fields that refer to the same published part. */
export function textPartReference(messageId: string, revision: number, partId: string, range: TextRange, path?: Reference['path']) {
  return { messageId, revision, partId, ...(path ? { path } : {}), range };
}

/** Textareas expose LF even for a published CRLF part. Map both endpoints
 * back to that exact edition before constructing a fragment reference. */
export function textareaSelection(text: string, field: HTMLTextAreaElement | null): TextRange | undefined {
  if (!field || field.selectionEnd <= field.selectionStart) return;
  function offset(index: number) {
    if (!text.includes('\r\n')) return index;
    let raw = 0;
    for (let i = 0; i < index; i++) {
      raw += text[raw] === '\r' && text[raw + 1] === '\n' ? 2 : 1;
    }
    return raw;
  }
  const start = offset(field.selectionStart), end = offset(field.selectionEnd);
  if (text.slice(start, end).trim()) return { start, end };
}

/** A DOM range must stay inside one versioned content part. Offsets use UTF-16. */
export function capturePartSelection(container: HTMLElement, message: DemoMessage, selection = window.getSelection()): UnitSelection | null {
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const startElement = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer as Element : range.startContainer.parentElement;
  const endElement = range.endContainer.nodeType === Node.ELEMENT_NODE ? range.endContainer as Element : range.endContainer.parentElement;
  const partElement = startElement?.closest<HTMLElement>('[data-message-part-id]');
  const endPart = endElement?.closest<HTMLElement>('[data-message-part-id]');
  if (partElement !== endPart) return null;
  // Legacy messages have no parts, but their readable body is still explicit.
  // Never fall back to the entire card: it also contains generated join hints.
  const textContainer = partElement ?? (!message.parts ? startElement?.closest<HTMLElement>('.message-card-body') : null);
  if (!textContainer || !container.contains(textContainer)) return null;
  if (!textContainer.contains(range.startContainer) || !textContainer.contains(range.endContainer)) return null;
  const text = range.toString();
  if (!text.trim()) return null;
  const before = range.cloneRange();
  before.selectNodeContents(textContainer);
  before.setEnd(range.startContainer, range.startOffset);
  const start = before.toString().length;
  const partId = textContainer.dataset.messagePartId ?? message.parts?.find(part => ['text', 'code', 'web'].includes(part.type))?.id ?? 'content';
  const revision = Number(textContainer.dataset.messageRevision) || message.revision || 1;
  const path = textContainer.dataset.messagePartPath ? JSON.parse(textContainer.dataset.messagePartPath) : undefined;
  return {
    messageId: message.id,
    reference: textPartReference(message.id, revision, partId, { start, end: start + text.length }, path),
    selection: { kind: 'text', start, len: text.length, text },
  };
}
