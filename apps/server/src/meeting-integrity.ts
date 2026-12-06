import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  entryValue,
  entryDigest,
  inspectMeetingBatch,
  meetingHeader,
  receiptPayload,
  type MeetingDelta,
  type MeetingScope,
  type MeetingReceipt,
} from '@gonglun/core';

export function meetingAuthority(carrier: string, secret: string | Buffer) {
  const mac = (m: MeetingScope, r: Omit<MeetingReceipt, 'signature'>) =>
    createHmac('sha256', secret)
      .update(receiptPayload(carrier, m, r))
      .digest();
  return {
    async seal(delta: MeetingDelta) {
      const receipts = await Promise.all(
        delta.entries.map(async (raw) => {
          const e = entryValue(raw);
          if (!e) throw new Error('无法签名的发言。');
          const r = { ...meetingHeader(e), digest: await entryDigest(e) };
          return { ...r, signature: mac(delta, r).toString('hex') };
        }),
      );
      // An authenticated history response can carry the organizer's observation of
      // a damaged record. Store that observation independently on the member's mirror.
      const entries: unknown[] = [...delta.entries];
      for (const changed of delta.modified ?? []) {
        const r = { ...meetingHeader(changed), digest: '0'.repeat(64) };
        receipts.push({ ...r, signature: mac(delta, r).toString('hex') });
        entries.push({
          id: changed.id,
          ...(changed.currentText !== undefined && { text: changed.currentText }),
        });
      }
      return { ...delta, modified: undefined, entries, receipts };
    },
    inspect: (raw: unknown, m: MeetingScope) =>
      inspectMeetingBatch(
        raw,
        m,
        (r) =>
          !r.device &&
          !r.nonce &&
          /^[0-9a-f]{64}$/.test(r.signature) &&
          timingSafeEqual(mac(m, r), Buffer.from(r.signature, 'hex')),
      ),
  };
}

export function checkArchiveIndex(batch: MeetingDelta, ids: ReadonlySet<string>): MeetingDelta {
  const modified = [...batch.modified ?? []];
  const entries = batch.entries.filter(entry => {
    if (ids.has(entry.id)) return true;
    modified.push({ ...meetingHeader(entry), ...(entry.type === 'text' && { currentText: entry.text }) });
    return false;
  });
  return { ...batch, entries, ...(modified.length && { modified }) };
}
