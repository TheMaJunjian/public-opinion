import { extendDigest, firstDigest } from '../../../packages/core/src/git-archive.js';
import type { PaidBatch } from '@gonglun/core';
import { gitArchiveSchema } from '../../server/src/git-live-schema.js';
import type { Postgres } from '../../server/src/postgres.js';

/** Backfill the authenticated prefix in bounded pages, without reserializing signed JSON in SQL. */
export async function migrateGitArchive(db: Postgres) {
  await db.exec(gitArchiveSchema);
  const rooms = await db.prepare('SELECT repo,issue,tail FROM git_live_rooms ORDER BY repo,issue')
    .all<{repo:number;issue:number;tail:number}>();
  for (const {repo,issue,tail} of rooms) {
    let previous: Uint8Array = firstDigest(), cursor = 0;
    while (cursor < tail) {
      const rows = await db.prepare('SELECT seq,batch,digest FROM git_live_batches WHERE repo=$1 AND issue=$2 AND seq>$3 ORDER BY seq LIMIT 100')
        .all<{seq:number;batch:PaidBatch|null;digest:Buffer|null}>(repo,issue,cursor);
      if (!rows.length) throw new Error('Git 实时讨论缺少历史批次，已停止迁移。');
      const digests = rows.map(({seq,batch,digest}) => {
        if (seq !== ++cursor || seq > tail || (!batch && !digest)) throw new Error('Git 实时讨论历史不连续，已停止迁移。');
        previous = batch ? extendDigest(previous,batch) : digest!;
        if (digest && !digest.equals(previous)) throw new Error('Git 实时讨论存档与历史摘要不一致。');
        return Buffer.from(previous).toString('hex');
      });
      await db.prepare("UPDATE git_live_batches b SET digest=decode(d.hex,'hex') FROM unnest($3::bigint[],$4::text[]) AS d(seq,hex) WHERE b.repo=$1 AND b.issue=$2 AND b.seq=d.seq AND b.digest IS NULL")
        .run(repo,issue,rows.map(row=>row.seq),digests);
    }
    await db.prepare('UPDATE git_live_rooms SET digest=$3 WHERE repo=$1 AND issue=$2').run(repo,issue,Buffer.from(previous));
  }
  await db.exec('ALTER TABLE git_live_batches ALTER COLUMN digest SET NOT NULL');
}
