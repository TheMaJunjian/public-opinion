import { translate } from '../i18n/messages';
import {
  deviceIds,
  deviceSignatureAlgorithm,
  entryDigest,
  entryValue,
  hexBytes,
  readDeviceBatch,
  meetingHeader,
  mapMeetingPartReferences,
  receiptPayload,
  type MeetingDelta,
  type MeetingReceipt,
} from '@gonglun/core';
export { readDeviceBatch };

const deviceDatabase = 'gonglun-meeting-device';

export async function clearMeetingDevice() {
  if (typeof indexedDB === 'undefined') return;
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(deviceDatabase);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function loadDevice() {
  const fresh = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
    'sign',
    'verify',
  ]);
  return new Promise<CryptoKeyPair>((resolve, reject) => {
    const open = indexedDB.open(deviceDatabase, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result,
        tx = db.transaction('keys', 'readwrite'),
        store = tx.objectStore('keys');
      const read = store.get('speech');
      let pair = fresh;
      read.onsuccess = () => {
        if (read.result) pair = read.result;
        else store.add(fresh, 'speech');
      };
      tx.oncomplete = () => {
        db.close();
        resolve(pair);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}
export async function signDeviceBatch(delta: MeetingDelta, carrier: string, githubUserId?: number): Promise<MeetingDelta> {
  if (delta.receipts) {
    const checked = await readDeviceBatch(delta, delta, carrier, githubUserId);
    if (
      checked.modified?.length ||
      JSON.stringify(checked.entries) !== JSON.stringify(delta.entries.map(e => entryValue(e, githubUserId !== undefined)))
    )
      throw new Error(translate('待发送发言的签名无效。'));
    return delta;
  }
  const pair = await loadDevice();
  const publicKey = hexBytes(await crypto.subtle.exportKey('raw', pair.publicKey));
  const ids = new Map<string, string>();
  const reference = (id: string) => ids.get(id) ?? id;
  const signed = new Map<string, { entry: MeetingDelta['entries'][number]; receipt: MeetingReceipt }>();
  // The native editor appends dependencies before the relations that refer to them.
  const entries = githubUserId !== undefined ? delta.entries :
    [...delta.entries].sort((a, b) => Number(a.type === 'reply') - Number(b.type === 'reply'));
  for (const raw of entries) {
    const entry = entryValue({
      ...raw,
      ...(raw.type === 'native' && { parts: mapMeetingPartReferences(raw.parts, reference) }),
      ...(raw.type === 'reply' && {
        source: reference(raw.source),
        targets: raw.targets.map(reference),
      }),
    }, githubUserId !== undefined);
    if (!entry || signed.has(raw.id)) throw new Error(translate('待发送的发言格式无效。'));
    const digest = await entryDigest(entry);
    Object.assign(entry, await deviceIds(carrier, delta, publicKey, entry.speaker, raw.id, digest, githubUserId));
    ids.set(raw.id, entry.id);
    const receipt = { ...meetingHeader(entry), device: publicKey, nonce: raw.id, digest, ...(githubUserId !== undefined && { githubUserId }) };
    const bytes = new TextEncoder().encode(receiptPayload(carrier, delta, receipt));
    signed.set(raw.id, {
      entry,
      receipt: {
        ...receipt,
        signature: hexBytes(await crypto.subtle.sign(deviceSignatureAlgorithm, pair.privateKey, bytes)),
      },
    });
  }
  const ordered = delta.entries.map((e) => signed.get(e.id)!);
  return { ...delta, entries: ordered.map((s) => s.entry), receipts: ordered.map((s) => s.receipt) };
}
