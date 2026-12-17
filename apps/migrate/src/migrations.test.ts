import { afterEach, expect, it } from 'vitest';
import { Mutation, Store } from '../../server/src/db.js';
import { migrationsFor, runMigrations } from './migrations.js';
import { DATABASE_MIGRATIONS } from '../../server/src/database-version.js';
import { cleanupTestDatabases, createTestApp, createTestStore, newTestSchema, testDatabaseUrl } from '../../server/src/test-database.js';
import { register } from '../../server/src/test-discussion-user.js';
import { defaultContactPolicy, PARTICIPATION_AGREEMENT_VERSION, replayArchive } from '@gonglun/core';
import { createAccount } from '../../server/src/auth.js';

afterEach(cleanupTestDatabases);

it('upgrades a v58 journal to public response invitations without changing accounts or inventing invitations', async () => {
  const store = await createTestStore();
  // Reconstruct the previous schema in this test's private namespace.
  await store.transaction(async () => {
    await store.db.exec(`DROP TABLE invitation_reward_votes,invitation_reward_shares,invitation_reward_items,
      invitation_events,invitation_contributions,response_invitations,contact_policies,contact_blocks;
      DROP INDEX display_stances_author;
      DELETE FROM schema_migrations WHERE version >= 59;`);
    await store.set('rules', { ...await store.rules(), initialGrant: 321 });
    await createAccount(store, { name: '升级前的与会者', acceptedAgreementVersion: PARTICIPATION_AGREEMENT_VERSION }, '');
  });
  const journal = () => store.db.prepare('SELECT * FROM changes ORDER BY sequence').all();
  const accounts = () => store.db.prepare('SELECT * FROM accounts ORDER BY "userId"').all();
  const previous = await journal(), balances = await accounts();
  expect(balances).toMatchObject([{ available: 321 }]);
  for (let i = 0; i < 2; i++) await runMigrations(store.db, migrationsFor(store));
  expect(await journal()).toEqual(previous);
  expect(await accounts()).toEqual(balances);
  expect(await store.db.prepare('SELECT * FROM response_invitations').all()).toEqual([]);
  expect(await store.db.prepare('SELECT * FROM contact_blocks').all()).toEqual([]);
  expect(await store.db.prepare('SELECT name FROM schema_migrations WHERE version=59').get()).toEqual({ name: 'public-response-invitations' });
  expect(await store.db.prepare("SELECT to_regclass('display_stances_author')::text AS idx").get()).toEqual({ idx: 'display_stances_author' });
  expect(await store.db.prepare('SELECT "reviewerCutoff","rewardCount" FROM response_invitations').all()).toEqual([]);
});

it('preserves a v61 whole reward and a live annotated dispute when per-question settlement is installed', async () => {
  const app = await createTestApp();
  const { store } = app;
  const asker = await register(app, '旧邀请人'), speaker = await register(app, '旧受邀人');
  const question = await asker.write('多远？多久？');
  const invite = (await asker.post('/relations', {
    relationType: 'INVITE_RESPONSE', targetRefs: [{ reference: { messageId: question, revision: 1 } }],
    questionRefs: [0, 3].map(start => ({ messageId: question, revision: 1, partId: 'body', range: { start, end: start + 3 } })),
    payload: { amount: 23, policy: defaultContactPolicy, inviteeId: speaker.id, termsVersion: 1, requirement: 'answer' },
    recommendation: 1,
  }).expect(201)).body.id;
  await speaker.act('INVITE_ANSWER', invite, {}, await speaker.write('步行五分钟。')).expect(201);
  await asker.act('INVITE_DISPUTE', invite, { itemNumbers: [1], content: '缺少距离。' }).expect(201);
  const before = await asker.detail(invite), account = await asker.account(), cursor = await store.latestSequence();
  // Reconstruct only the V61 schema in this disposable namespace.
  await store.transaction(() => store.db.exec(`
    DROP TABLE invitation_reward_votes,invitation_reward_shares,invitation_reward_items;
    ALTER TABLE response_invitations DROP COLUMN "rewardCount";
    ALTER TABLE invitation_events DROP COLUMN "perItem";
    CREATE UNIQUE INDEX invitation_single_dispute ON invitation_events("invitationId") WHERE action='invite-dispute';
    CREATE UNIQUE INDEX invitation_single_vote ON invitation_events("invitationId","actorId") WHERE vote IS NOT NULL;
    DELETE FROM schema_migrations WHERE version=62;`));
  for (let n = 0; n < 2; n++) await runMigrations(store.db, migrationsFor(store));
  expect(await store.latestSequence()).toBe(cursor);
  expect(await asker.account()).toEqual(account);
  expect(await asker.detail(invite)).toEqual(before);
  expect(before).toMatchObject({ amount: 23, settlement: 'disputed', objection: { itemNumbers: [1] } });
  expect(before.rewards).toBeUndefined();
  await speaker.act('INVITE_RETURN', invite).expect(201);
  expect(await asker.account()).toMatchObject({ available: account.available + 23, locked: account.locked - 23 });
});

it.each([false, true])('upgrades a v53 Feishu journal while preserving existing grants (has grant_hash: %s)', async hasGrantHash => {
  const store = await createTestStore();
  const migrations = migrationsFor(store);
  expect(migrations.map(({name}) => name)).toEqual([...DATABASE_MIGRATIONS]);
  await store.transaction(async () => {
    await store.db.exec('DELETE FROM schema_migrations WHERE version >= 54');
    await store.db.exec("INSERT INTO feishu_meeting_initializations(source_hash, phase) VALUES ('a', 'preparing'), ('b', 'completed')");
    if (hasGrantHash) await store.db.exec("UPDATE feishu_meeting_initializations SET grant_hash='saved-grant' WHERE source_hash='a'");
    else await store.db.exec('ALTER TABLE feishu_meeting_initializations DROP COLUMN grant_hash');
  });
  await runMigrations(store.db, migrations);
  const journals = await store.db.prepare('SELECT source_hash,phase,grant_hash FROM feishu_meeting_initializations ORDER BY source_hash').all();
  expect(journals).toEqual([
    {source_hash:'a', phase:'preparing', grant_hash:hasGrantHash ? 'saved-grant' : null},
    {source_hash:'b', phase:'completed', grant_hash:null},
  ]);
  expect(await store.db.prepare('SELECT name FROM schema_migrations WHERE version=54').get()).toEqual({name:'feishu-initialization-grant-hash'});
});

it('upgrades an unversioned journal with rollback gaps once, preserving public cursors and history', async () => {
  const schema = newTestSchema(), store = await createTestStore(schema);
  await store.transaction(async () => { const tx = new Mutation(store); await tx.create('system', [{id:'body',type:'text',text:'旧记录'}]); await tx.commit(); });
  await expect(store.transaction(async () => { await new Mutation(store).commit(); throw new Error('rollback'); })).rejects.toThrow('rollback');
  await store.transaction(() => new Mutation(store).commit());
  const original = await store.db.prepare('SELECT sequence,body FROM changes ORDER BY sequence').all();
  // Recreate the pre-versioned database boundary, only inside this isolated test schema.
  await store.transaction(async () => {
    await store.db.exec("UPDATE changes SET body=(body::jsonb - 'previousSequence')::text");
    await store.db.exec('DROP TABLE schema_migrations');
  });
  const [first, second] = await Promise.all([createTestStore(schema), createTestStore(schema)]);
  const upgraded = await first.db.prepare('SELECT sequence,body FROM changes ORDER BY sequence').all();
  const decoded = (rows: typeof original) => rows.map(row => ({ sequence: row.sequence, body: JSON.parse(row.body) }));
  expect(decoded(upgraded.slice(0,original.length))).toEqual(decoded(original));
  expect(upgraded).toHaveLength(original.length+1);
  expect(replayArchive({format:'gonglun-2',changes:upgraded.map(row=>JSON.parse(row.body))}).changeCount).toBe(3);
  expect(await second.db.prepare('SELECT version FROM schema_migrations ORDER BY version').all()).toEqual(migrationsFor(second).map(({version})=>({version})));
  expect(await first.setting('region')).toBe(await store.setting('region'));
});

it('rolls back failed migrations and rejects an application older than the database', async () => {
  const store = await createTestStore(), migrations = migrationsFor(store);
  await expect(runMigrations(store.db, [...migrations, {version:migrations.length+1,name:'fails',up:async()=>{
    await store.db.exec('CREATE TABLE failed_upgrade(id INTEGER)');
    throw new Error('migration failed');
  }}])).rejects.toThrow('migration failed');
  expect((await store.db.prepare("SELECT to_regclass('failed_upgrade') AS table_name").get())!.table_name).toBeNull();
  expect((await store.db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get())!.version).toBe(migrations.length);
  await expect(runMigrations(store.db, migrations.slice(0,1))).rejects.toThrow('不兼容');
});

it('upgrades an existing converted Topic once across concurrent startups and preserves its message history', async () => {
  const schema = newTestSchema(), store = await createTestStore(schema);
  await store.transaction(async () => {
    const tx = new Mutation(store);
    await tx.create('system', [{id:'relation',type:'relation',relation:'classify',roles:{}},
      {id:'data',type:'data',value:{legacyTopicId:'old-topic',uiType:'CLASSIFY'}}], undefined, 'old-topic');
    await tx.create('system', [{id:'body',type:'text',text:'保留正文'}], undefined, 'member');
    await store.db.prepare('INSERT INTO memberships("memberId","parentId","sourceId") VALUES ($1,$2,$3)').run('member','old-topic','member');
    tx.memberships.set('member',{memberId:'member',parentId:'old-topic',sourceId:'member'});
    await tx.commit();
    // Reproduce the released v2 schema, before current query tables existed.
    await store.db.exec('DROP TABLE account_baselines,stake_positions,pool_checkpoints,message_state_checkpoints,settlement_access,published_round_reports');
    await store.db.exec('DELETE FROM schema_migrations WHERE version>=3');
  });
  const before = await store.db.prepare('SELECT * FROM messages ORDER BY id').all();
  const sequence = await store.latestSequence();
  const inspection = await Store.inspect(testDatabaseUrl(), {schema}, async existing => ({
    sequence: await existing.latestSequence(), version: (await existing.db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get())!.version,
  }));
  expect(inspection).toEqual({sequence, version:2});
  await expect(Store.inspect(testDatabaseUrl(), {schema}, existing => existing.set('forbidden',true))).rejects.toThrow('read-only');
  const [first,second] = await Promise.all([createTestStore(schema),createTestStore(schema)]);
  expect(await first.latestSequence()).toBe(sequence+2);
  expect(await second.db.prepare('SELECT * FROM memberships').all()).toEqual([]);
  const after=await first.db.prepare('SELECT * FROM messages ORDER BY id').all();
  expect(after.map(row=>row.id)).toEqual(before.map(row=>row.id));
  expect(JSON.parse(String(after.find(row=>row.id==='old-topic')!.body)).parts).not.toEqual(JSON.parse(String(before.find(row=>row.id==='old-topic')!.body)).parts);
  expect(await second.setting('retired-organizations')).toEqual(['old-topic']);
  expect(await second.db.prepare('SELECT name FROM schema_migrations WHERE version=3').get()).toEqual({name:'retire-converted-topic-containers'});
});
