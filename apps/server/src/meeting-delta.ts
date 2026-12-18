import { z } from 'zod';
import { isSpeakerTitle } from '@gonglun/core';

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
export const meetingUuid = z.string().regex(new RegExp('^' + uuid + '$', 'i'));
export const meetingEntryId = z.string().regex(new RegExp('^local:' + uuid + '$', 'i'));
const common = {
  id: meetingEntryId,
  speakerId: z.string().regex(new RegExp('^local:user:' + uuid + '$', 'i')),
  speaker: z
    .string()
    .max(200)
    .refine((value) => !!value.trim()),
  at: z.string().refine((value) => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value),
};
const historyModified = z.object({ ...common, type: z.enum(['text', 'reply']), currentText: z.string().optional() }).strict();
// Match entryValue's canonical field order for archive retries and read-back checks.
const speakerTitle = z.string().refine(isSpeakerTitle, '发言爵位无效').optional();
const delta = z
  .object({
    format: z.literal('gonglun-meeting-delta'),
    version: z.literal(1),
    meetingId: meetingUuid,
    baseHash: z.string().regex(/^[a-f0-9]{64}$/),
    entries: z
      .array(
        z.discriminatedUnion('type', [
          z
            .object({ ...common, type: z.literal('text'), speakerTitle, text: z.string().refine((value) => !!value.trim()) })
            .strict(),
          z
            .object({
              ...common,
              type: z.literal('reply'),
              speakerTitle,
              source: meetingEntryId,
              targets: z.array(meetingEntryId).nonempty(),
            })
            .strict(),
        ]),
      )
      .nonempty(),
  })
  .strict();

// History can describe edits alone. New posts still require unique, nonempty entries.
export const historyDeltaSchema = delta.extend({
  entries: z.array(delta.shape.entries.element),
  modified: z.array(historyModified).optional(),
});
export const meetingDeltaSchema = delta.refine(
  ({ entries }) =>
    new Set(entries.map((entry) => entry.id)).size === entries.length &&
    entries.every(
      (entry) =>
        entry.type !== 'reply' ||
        (!entry.targets.includes(entry.source) && new Set(entry.targets).size === entry.targets.length),
    ),
  '发言或回复编号重复',
);
