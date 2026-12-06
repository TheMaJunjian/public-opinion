import { createHash } from 'node:crypto';
import type { FeishuMeetingSource } from '@gonglun/core';
import type { Store } from './db.js';

type Phase = 'preparing' | 'granting' | 'completed';
const sourceHash = (source: FeishuMeetingSource) =>
  createHash('sha256').update(JSON.stringify([source.baseToken, source.tableId])).digest('hex');
export async function registeredFeishuGrant(store: Store, source: FeishuMeetingSource): Promise<string | undefined> {
  const row = await store.db.prepare('SELECT grant_hash FROM feishu_meeting_initializations WHERE source_hash=$1').get(sourceHash(source));
  return row?.grant_hash ?? undefined;
}
export interface FeishuInitializationJournal {
  readonly phase: 'new' | Phase;
  readonly grant?: string;
  begin(grantHash: string): Promise<void>;
  cancelBeforeWrite(): Promise<void>;
  markGranting(): Promise<void>;
  complete(): Promise<void>;
}

/** The document owns its records. Only bootstrap progress survives here so
 * a retry can finish our own work without restoring a revoked invitation. */
export function withFeishuInitialization<T>(store: Store, source: FeishuMeetingSource,
  run: (journal: FeishuInitializationJournal) => Promise<T>) {
  const key = JSON.stringify([source.baseToken, source.tableId]);
  const hash = sourceHash(source);
  return store.db.withSessionLock('gonglun-feishu', key, async client => {
    const result = await client.query<{phase: Phase; grant_hash: string | null}>(
      'SELECT phase,grant_hash FROM feishu_meeting_initializations WHERE source_hash=$1', [hash]);
    let phase: 'new' | Phase = result.rows[0]?.phase ?? 'new';
    let grant = result.rows[0]?.grant_hash ?? undefined;
    async function save(next: Phase, target = grant) {
      await client.query(`INSERT INTO feishu_meeting_initializations(source_hash,phase,grant_hash) VALUES ($1,$2,$3)
        ON CONFLICT(source_hash) DO UPDATE SET phase=EXCLUDED.phase, grant_hash=EXCLUDED.grant_hash`, [hash, next, target ?? null]);
      phase = next;
      grant = target;
    }
    return run({
      get phase() { return phase; },
      get grant() { return grant; },
      begin: grantHash => save('preparing', grantHash),
      async cancelBeforeWrite() {
        if (phase !== 'preparing') return;
        await client.query("DELETE FROM feishu_meeting_initializations WHERE source_hash=$1 AND phase='preparing'", [hash]);
        phase = 'new';
        grant = undefined;
      },
      markGranting: () => save('granting'),
      complete: () => save('completed'),
    });
  });
}
