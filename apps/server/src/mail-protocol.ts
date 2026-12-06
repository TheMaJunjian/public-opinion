import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { MeetingDelta } from '@gonglun/core';
import { displayName, emailAddress, type MailConfig } from './mail-meeting-access.js';
import { historyModified, meetingDeltaSchema, meetingUuid } from './meeting-delta.js';

export const mailTitle = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[^\p{Cc}]+$/u);
export const mailCursor = z.string().regex(/^\d{1,20}:\d{1,10}$/);
const secret = z.string().regex(/^[a-f0-9]{64}$/);
const mailbox = z.object({ validity: z.string().regex(/^\d{1,20}$/), next: z.number().int().positive(), count: z.number().int().nonnegative() }).strict();
export const maxPacketBytes = 4 * 1024 * 1024;
export const packetSchema = z
  .object({
    version: z.literal(1),
    id: meetingUuid,
    meetingId: meetingUuid,
    owner: emailAddress,
    member: emailAddress,
    content: z.string().max(maxPacketBytes),
    proof: secret.optional(),
  })
  .strict();
export type MailPacket = z.infer<typeof packetSchema>;
export type MailAddressing = Pick<MailPacket, 'meetingId' | 'owner' | 'member'>;
const bodySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('invite'), title: mailTitle, token: secret }).strict(),
  z.object({ kind: z.literal('join'), name: displayName }).strict(),
  z.object({ kind: z.literal('joined'), name: displayName, speakerId: meetingUuid, token: secret }).strict(),
  z.object({ kind: z.literal('pull'), after: mailCursor.nullable(), mailbox: mailbox.optional() }).strict(),
  z
    .object({
      kind: z.literal('history'),
      integrity: z.literal(1),
      mailbox: mailbox.optional(),
      reset: z.literal(true).optional(),
      after: mailCursor.nullable(),
      cursor: mailCursor,
      more: z.boolean(),
      deltas: z.array(meetingDeltaSchema.innerType().extend({
        entries: z.array(meetingDeltaSchema.innerType().shape.entries.element),
        modified: z.array(historyModified).optional(),
      })).max(4),
    })
    .strict(),
  z.object({ kind: z.literal('post'), delta: meetingDeltaSchema }).strict(),
  z.object({ kind: z.literal('posted'), integrity: z.literal(1) }).strict(),
  z.object({ kind: z.literal('retry') }).strict(),
  z.object({ kind: z.literal('rejected'), message: z.string().max(300) }).strict(),
]);
type ParsedBody = z.infer<typeof bodySchema>;
export type MailBody =
  | Exclude<ParsedBody, { kind: 'post' | 'history' }>
  | { kind: 'post'; delta: MeetingDelta }
  | (Omit<Extract<ParsedBody, { kind: 'history' }>, 'deltas'> & { deltas: MeetingDelta[] });
export function readBody(content: string): MailBody | undefined {
  try {
    return bodySchema.parse(JSON.parse(content));
  } catch {
    return;
  }
}
export function memberToken(
  config: MailConfig,
  address: MailAddressing,
  speakerId: string,
  scope: 'invite' | 'member',
) {
  return createHmac('sha256', config.key)
    .update(
      JSON.stringify([
        'mail-exchange-v1',
        scope,
        address.meetingId,
        address.owner,
        address.member,
        speakerId,
      ]),
    )
    .digest('hex');
}
function proof(packet: MailPacket, token: string) {
  return createHmac('sha256', Buffer.from(token, 'hex'))
    .update(
      JSON.stringify([
        packet.version,
        packet.id,
        packet.meetingId,
        packet.owner,
        packet.member,
        packet.content,
      ]),
    )
    .digest('hex');
}
export function makePacket(
  address: MailAddressing,
  body: MailBody,
  token?: string,
  id: string = randomUUID(),
) {
  const packet: MailPacket = { ...address, version: 1, id, content: JSON.stringify(body) };
  if (token) packet.proof = proof(packet, token);
  return packet;
}
export function authentic(packet: MailPacket, token: string) {
  return (
    !!packet.proof &&
    timingSafeEqual(Buffer.from(packet.proof, 'hex'), Buffer.from(proof(packet, token), 'hex'))
  );
}
