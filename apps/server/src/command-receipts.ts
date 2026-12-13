import { createHash } from 'node:crypto';
import { z } from 'zod';
import { assertActiveAccount } from './account-access.js';
import { DomainError, type Store } from './db.js';

export const receiptSchema = z.object({
    requestId: z.guid(), digest: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
type Fingerprint = z.infer<typeof receiptSchema>;
const digestOf = (input: string) => createHash('sha256').update(input).digest('hex');
// A stopped request occupies the same unique key as a completed batch. This
// shape can never be a valid batch and stores no draft content.
const stoppedInput = (digest: string) => JSON.stringify({ stoppedDigest: digest });
export const stoppedBatch = (stored: string, incoming: string) => stored === stoppedInput(digestOf(incoming));

export async function commandReceipt(store: Store, owner: string, check: Fingerprint) {
    const row = await store.db.prepare('SELECT input FROM command_requests WHERE "userId"=$1 AND "requestId"=$2')
        .get(owner, check.requestId);
    if (!row) return { confirmed: false };
    const input = String(row.input);
    if (JSON.parse(input).stoppedDigest) {
        return input === stoppedInput(check.digest) ? { confirmed: false, stopped: true } : { confirmed: false };
    }
    return { confirmed: digestOf(input) === check.digest };
}

export function stopPendingBatch(store: Store, owner: string, check: Fingerprint) {
    // Serialize with executeBatch, including its initial lookup. Whichever
    // arrives first wins. Never replace or roll back an existing receipt.
    return store.transaction(async () => {
        await assertActiveAccount(store, owner);
        await store.db.prepare('INSERT INTO command_requests ("userId","requestId",input,result) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING')
            .run(owner, check.requestId, stoppedInput(check.digest), JSON.stringify({ stopped: true, results: [] }));
        const receipt = await commandReceipt(store, owner, check);
        if (!receipt.confirmed && !receipt.stopped) throw new DomainError('请求编号已经用于其他内容', 409);
        return receipt;
    });
}
