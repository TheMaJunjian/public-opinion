import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { DomainError } from './db.js';

export type PagePosition = { sequence: number; id: string };

// A window may end on an inaccessible message. Keep its ID and even the
// position opaque. Like a recommendation session, a restart expires the cursor.
const key = randomBytes(32);
export function pageContinuation(scope: readonly (string | undefined)[], cursor: string | number | undefined, expired: string) {
  const context = Buffer.from(JSON.stringify(scope));
  let position: PagePosition = { sequence: typeof cursor === 'number' ? cursor : Number.MAX_SAFE_INTEGER, id: '' };
  if (typeof cursor === 'string') {
    try {
      const data = Buffer.from(cursor, 'base64url');
      const reader = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
      reader.setAAD(context);
      reader.setAuthTag(data.subarray(12, 28));
      position = JSON.parse(Buffer.concat([reader.update(data.subarray(28)), reader.final()]).toString('utf8'));
    } catch { throw new DomainError(expired, 409); }
  }
  return {
    position,
    after({ sequence, id }: PagePosition) {
      const iv = randomBytes(12), writer = createCipheriv('aes-256-gcm', key, iv);
      writer.setAAD(context);
      const data = writer.update(JSON.stringify({ sequence, id }));
      const tail = writer.final();
      return Buffer.concat([iv, writer.getAuthTag(), data, tail]).toString('base64url');
    },
  };
}

/** One journal change may contain several records with the same sequence. */
export async function scanVisiblePage<T>(
  scope: readonly (string | undefined)[], cursor: string | number | undefined,
  load: (before: PagePosition, limit: number) => Promise<(PagePosition & { item?: T })[]>) {
  const { position, after } = pageContinuation(scope, cursor, '这次翻页已失效，请返回第一页');
  const items: T[] = [];
  let before = position;
  for (let i = 0; i < 4; i++) {
    const batch = await load(before, 25);
    for (const { sequence, id, item } of batch) {
      if (item && items.length === 10) return { items, nextCursor: after(before) };
      if (item) items.push(item);
      before = { sequence, id };
    }
    if (batch.length < 25) return { items };
  }
  return { items, nextCursor: after(before) };
}
