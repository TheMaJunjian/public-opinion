import { sourceText, systemLabel, translate, type Message } from './messages';

// The warning list is a derived view. Keep its original strings for exports
// and diagnostics, and retain the templates for an already-open viewer.
// Only fields explicitly marked as labels are translated; data stays literal.
type Field = string | number | { label: string };
export type ArchiveNotice = [Message, ...Field[]];

export function archiveNoticeText([key, ...fields]: ArchiveNotice, original = false) {
  return (original ? sourceText : translate)(key, ...fields.map(field =>
    typeof field !== 'object' ? field : original ? field.label : systemLabel(field.label)));
}
