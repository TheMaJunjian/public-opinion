import { afterEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { load } from 'js-yaml';
import 'fake-indexeddb/auto';
import { runPointsWorkflow } from '../../scripts/git-points/worker';
import { gitPointsWorkflow } from '../gitPointsWorkflow';
import { signDeviceBatch } from '../src/utils/meetingDevice';
import { clockMarker, pointsMarker, publicationId, type GitPointsPolicy } from '../../packages/core/src/git-points';
import { GitPointAudit, type GitEvidenceRequest } from '../../packages/core/src/git-points-audit';
import { nextUsageRefresh } from '../../packages/core/src/usage-clock';
import { centralBinding } from '../../packages/core/src/git-live';
import { githubSpeakerId, meetingHash } from '../../packages/core/src/meeting-integrity';

const repository = 'group/room', repositoryId = 618, actor = {id: 37, login: 'participant', type: 'User'};
const api = 'https://api.github.com/repos/' + repository, at = Date.parse('2026-04-09T12:00:00Z');
const iso = (time: number) => new Date(time).toISOString();
const policy: GitPointsPolicy = {version: 3, repositoryId, fee: 1, journal: 5, journalId: 555, activatedAt: iso(at - 1000)};
const room = {meetingId:randomUUID(), title:'讨论', createdAt:iso(at)};
const signal = new AbortController().signal;

function fixture() {
  let sequence = 0;
  function comment(issue: number, body: string, offset: number) {
    return {id: ++sequence, body, issue_url: api + '/issues/' + issue, user: actor, author_association: 'OWNER',
      created_at: iso(at + offset), updated_at: iso(at + offset)};
  }
  const rows: ReturnType<typeof comment>[] = [];
  const beat = (offset: number, round: number | null = null) => comment(5, clockMarker + JSON.stringify({repositoryId, beat:randomUUID(), round}), offset);
  async function publish(issue: number, offset: number, count = 1) {
    const baseHash = await meetingHash(JSON.stringify([room.meetingId, []]));
    const speakerId = await githubSpeakerId(actor.id);
    const delta = await signDeviceBatch({format:'gonglun-meeting-delta', version:1, meetingId:room.meetingId, baseHash,
      entries:Array.from({length:count}, () => ({id:'local:'+randomUUID(), speaker:actor.login, speakerId,
        at:iso(at), type:'text', text:'讨论原文'}))}, 'https://github.com/' + repository + '/issues/' + issue, actor.id);
    return comment(issue, pointsMarker + JSON.stringify({repositoryId, fee:count, delta}), offset);
  }
  const options = {serverTime: at, perPage: 100, failPage: 0};
  const request = vi.fn<GitEvidenceRequest>(async path => {
    if (path.startsWith('/issues/comments?')) {
      const params = new URL(api + path).searchParams;
      const since = Date.parse(params.get('since')!), page = Number(params.get('page')), start = (page - 1) * options.perPage;
      if (options.failPage === page) throw new Error('GitHub unavailable');
      const visible = rows.filter(row => Date.parse(row.updated_at) > since);
      const headers = new Headers({date:iso(options.serverTime)});
      if (visible.length > start + options.perPage) headers.set('link','<' + api + '/issues/comments?page=' + (page+1) + '>; rel="next"');
      return {data:visible.slice(start,start+options.perPage), response:new Response(null,{headers})};
    }
    if (['/issues/2','/issues/3','/issues/4'].includes(path)) return {response:new Response(), data:{
      number:Number(path.split('/')[2]),body:'<!-- gonglun-git-discussion-v1 -->\n'+JSON.stringify(room),author_association:'MEMBER',
      ...(path === '/issues/4' ? {pull_request: {}} : {})}};
    throw new Error('Unexpected request to ' + path);
  });
  return {rows, beat, comment, publish, request, options, audit:new GitPointAudit(policy, repository, request)};
}

it('reads original GitHub evidence across all pages and Issues, and applies the first affordable signed request exactly once', async () => {
  const f = fixture();
  f.options.perPage = 2;
  const opening = f.beat(0), one = f.beat(1000,opening.id);
  const first = await f.publish(3,1000), second = await f.publish(2,1000);
  const retry = f.comment(3, first.body,1250), tooLarge = await f.publish(2,3500,2);
  const third = await f.publish(2,4000);
  f.rows.push(one,first,opening,second,retry,f.beat(2000,one.id),f.beat(3000,one.id),tooLarge,third);
  const book = await f.audit.refresh(signal);
  expect(book.paid.get(3)?.length).toBe(1);
  expect(book.paid.get(2)?.length).toBe(1);
  expect(book.accounts.get(actor.id)).toMatchObject({available:0,count:6,usage:{earned:2}});
  expect(book.histories.get(actor.id)?.map(r => [r.kind,r.comment,r.amount,r.accepted])).toEqual([
    ['usage',one.id,1,true],['publish',first.id,-1,true],['publish',second.id,-1,false],
    ['usage',f.rows[6].id,1,true],['publish',tooLarge.id,-2,false],['publish',third.id,-1,true]]);
  for (const row of f.rows) row.user = {...row.user, login:'renamed'};
  const reread = await f.audit.refresh(signal,true,f.audit.checkpoint);
  expect(reread.paid.get(3)?.[0].login).toBe('renamed');
});

it('rejects unearned points, edited or foreign evidence, altered fees, unsigned contents and a different GitHub author', async () => {
  const f = fixture();
  const post = await f.publish(2,5000), other = {id:77,login:'reader',type:'User'};
  const opening = f.beat(0), child = (offset: number) => f.beat(offset,opening.id);
  f.rows.push(opening, {...child(1000), author_association:'NONE'}, {...child(2000),user:{...actor,type:'Bot'}},
    {...child(3000),updated_at:iso(at+3500)}, {...child(4000),issue_url:api+'/issues/2'},
    {...child(4000),issue_url:api.replace('group','other')+'/issues/5'}, {...child(4000),user:other},
    f.comment(5,clockMarker + JSON.stringify({repositoryId,beat:randomUUID(),round:opening.id,amount:900}),4500),
    f.comment(5,clockMarker + JSON.stringify({repositoryId:321,beat:randomUUID(),round:opening.id}),4500), post);
  let book = await f.audit.refresh(signal);
  expect(book.accounts.get(actor.id)?.available).toBe(0);
  expect(book.paid.size).toBe(0);
  const valid = await f.publish(2,8000);
  f.rows.push(child(6000), {...f.comment(2,valid.body,7000),user:other},
    f.comment(2,valid.body.replace('"fee":1','"fee":0'),7000),f.comment(3,valid.body,7000),
    f.comment(2,valid.body.replace('讨论原文','改写'),7010), await f.publish(4,7020),
    f.comment(2,valid.body.replace('"repositoryId":618','"repositoryId":99'),7030),valid);
  book = await f.audit.refresh(signal);
  expect(book.paid.get(2)?.map(b=>publicationId(b.delta))).toEqual([publicationId(JSON.parse(valid.body.slice(pointsMarker.length)).delta)]);
  expect(book.accounts.get(actor.id)).toMatchObject({available:0,count:3});
});

it('cannot recognize a previous balance or paid batch on a fresh device without source time and spend evidence', async () => {
  const f = fixture(), post = await f.publish(2,1500);
  f.rows.push(post);
  const book = await f.audit.refresh(signal);
  expect(book.histories.get(actor.id)?.[0]).toMatchObject({accepted:false,balance:0});
  expect(book.paid.size).toBe(0);
  expect(f.request.mock.calls.map(([path])=>path).every(path=>path.startsWith('/issues'))).toBe(true);
});

it('fails closed on incomplete pages and a removed debit, including after reopening with the previous checkpoint', async () => {
  const f = fixture();
  f.options.perPage = 2;
  const opening = f.beat(0);
  f.rows.push(opening,f.beat(1000,opening.id),await f.publish(2,1500));
  f.options.failPage = 2;
  await expect(f.audit.refresh(signal)).rejects.toThrow('unavailable');
  expect(() => f.audit.book).toThrow('核对');
  f.options.failPage = 0;
  expect((await f.audit.refresh(signal)).accounts.get(actor.id)?.available).toBe(0);
  const saved = f.audit.checkpoint;
  f.rows.pop();
  await expect(f.audit.refresh(signal,true,saved)).rejects.toThrow('历史不一致');
  expect(() => f.audit.book).toThrow('核对');
  const reopened = new GitPointAudit(policy,repository,f.request);
  await expect(reopened.refresh(signal,true,saved)).rejects.toThrow('历史不一致');
});

it('requires a complete live scan and valid original signatures to restore a deleted spend and its earned point', async () => {
  const f = fixture(), opening = f.beat(0), earn = f.beat(1000, opening.id), spend = await f.publish(2, 1500);
  f.rows.push(opening, earn, spend);
  await f.audit.refresh(signal);
  const witnessed = f.audit.checkpoint!, saved = structuredClone(f.audit.verifiedEvidence);
  f.rows.splice(1, 2);
  const nextRound = f.beat(3000, earn.id);
  f.rows.push(nextRound, f.comment(2, spend.body, 3500));
  const amended = structuredClone(saved);
  const debit = amended.find(row => row.kind === 'publish')!;
  const entry = debit.delta.entries[0];
  if (entry.type !== 'text') throw Error('Expected a signed text entry');
  entry.text = '替换正文并沿用原编号';
  const reopened = new GitPointAudit(policy, repository, f.request);
  await expect(reopened.refresh(signal, true, witnessed, async () => ({checkpoint:witnessed, records:amended}))).rejects.toThrow('历史不一致');
  const restore = vi.fn(async () => ({checkpoint:witnessed, records:saved}));
  f.options.perPage = 1;
  f.options.failPage = 2;
  await expect(reopened.refresh(signal, true, witnessed, restore)).rejects.toThrow('unavailable');
  expect(restore).not.toHaveBeenCalled();
  expect(() => reopened.book).toThrow('核对');
  f.options.failPage = 0;
  const book = await reopened.refresh(signal, true, witnessed, restore);
  expect(restore).toHaveBeenCalledOnce();
  expect([...reopened.recoveredProofs.keys()]).toEqual([earn.id, spend.id]);
  expect(book.histories.get(actor.id)?.map(row => [row.comment, row.amount])).toEqual([
    [earn.id, 1], [spend.id, -1], [nextRound.id, 1],
  ]);
  expect(book.accounts.get(actor.id)?.available).toBe(1);
  expect(book.paid.get(2)?.[0].delta.entries[0]).toMatchObject({type:'text', text:'讨论原文'});
  const allProofs = {checkpoint:reopened.checkpoint!, records:structuredClone(reopened.verifiedEvidence)};
  f.rows.push(f.beat(500, opening.id));
  await expect(reopened.refresh(signal, true, reopened.checkpoint, async () => allProofs)).rejects.toThrow('历史不一致');
  expect(() => reopened.book).toThrow('核对');
});

it('allows one overdue round, one pending Beijing-midnight credit and restarts at one second after returning', async () => {
  const f = fixture(), midnight = nextUsageRefresh(at);
  const opening = f.beat(0), earned = f.beat(1000,opening.id);
  f.rows.push(opening,f.beat(750,opening.id),earned,f.beat(1000,opening.id),f.comment(5,earned.body,3000),f.beat(3600_000,earned.id));
  f.options.serverTime = midnight + 3 * 86400_000;
  let book = await f.audit.refresh(signal);
  expect(book.accounts.get(actor.id)).toMatchObject({available:3,usage:{earned:0,readyAt:null}});
  expect(book.histories.get(actor.id)?.at(-1)).toMatchObject({amount:1,at:iso(midnight)});
  const later = f.options.serverTime - at;
  const resumed = f.beat(later);
  f.rows.push(resumed,f.beat(later+1000,resumed.id));
  book = await f.audit.refresh(signal);
  expect(book.accounts.get(actor.id)).toMatchObject({available:4,usage:{earned:1}});
});

it('resumes a repository audit beyond a thousand comments and extends that same book from the time boundary', async () => {
  const f = fixture();
  const opening = f.beat(0), first = f.beat(1000,opening.id);
  f.rows.push(opening,first);
  for (let i = 2; i < 1203; i++) f.rows.push(f.beat(i * 1000,opening.id));
  f.options.failPage = 11;
  await expect(f.audit.refresh(signal)).rejects.toThrow('unavailable');
  f.options.failPage = 0;
  const book = await f.audit.refresh(signal);
  expect(f.audit.fullPages).toBe(13);
  expect(f.request.mock.calls.filter(([url]) => url.endsWith('&page=1'))).toHaveLength(1);
  const checkpoint = f.audit.checkpoint!;
  f.request.mockClear();
  f.rows.push(f.beat(1250_000,first.id));
  expect(await f.audit.refresh(signal,false,checkpoint)).toBe(book);
  expect(f.request.mock.calls).toHaveLength(1);
  expect(f.audit.checkpoint?.count).toBe(1204);
  expect(book.accounts.get(actor.id)).toMatchObject({available: 2, usage:{earned:2}});
  expect(f.audit.checkpoint?.digest).not.toBe(checkpoint.digest);
  const fresh = new GitPointAudit(policy,repository,f.request);
  expect((await fresh.refresh(signal,true,f.audit.checkpoint)).accounts.get(actor.id)).toEqual(book.accounts.get(actor.id));
});

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
it('initializes a journal exactly once with only Issues write permission', async () => {
  const root = realpathSync(tmpdir()), dir = mkdtempSync(join(root,'gonglun-journal-test-'));
  try {
    vi.stubEnv('GONGLUN_PUBLIC_ORIGIN','https://points.example');
    const event = join(dir,'event.json');
    writeFileSync(event,JSON.stringify({repository:{id:repositoryId,default_branch:'main'}}));
    for (const [key,value] of Object.entries({GH_TOKEN:'fixture',GITHUB_REPOSITORY:repository,GITHUB_REF:'refs/heads/main',GITHUB_EVENT_PATH:event})) vi.stubEnv(key,value);
    const issues: unknown[] = [];
    let label = false;
    vi.stubGlobal('fetch',vi.fn(async (url: string, init: RequestInit) => {
      expect(new Headers(init.headers).get('Authorization')).toBe('Bearer fixture');
      if (url.endsWith('/labels/gonglun-points')) return Response.json({}, {status:label?200:404});
      if (url.endsWith('/labels') && init.method === 'POST') {label = true;return Response.json({}, {status:201});}
      if (url.includes('/issues?')) return Response.json(issues);
      if (url.endsWith('/issues') && init.method === 'POST') {
        const body=JSON.parse(String(init.body)).body;
        expect(centralBinding(body,repositoryId)).toMatchObject({origin:'https://points.example',legacy:false});
        issues.push({number:5,id:555,user:{type:'Bot',login:'github-actions[bot]'},body,created_at:iso(at)});
        return Response.json({}, {status:201});
      }
      throw Error('Unexpected setup request');
    }));
    await runPointsWorkflow();
    await runPointsWorkflow();
    expect(issues).toHaveLength(1);
    const yaml = load(await gitPointsWorkflow()) as {permissions:object; jobs:{setup:{steps:{run:string}[]};archive:{permissions:object;steps:{run:string}[]}}};
    expect(yaml.permissions).toEqual({issues:'write'});
    expect(yaml.jobs.archive.permissions).toEqual({contents:'write'});
    expect(yaml.jobs.archive.steps[0].run.length).toBeLessThanOrEqual(21_000);
    expect(()=>new Function('require', yaml.jobs.archive.steps[0].run)).not.toThrow();
    expect(()=>new Function('require', yaml.jobs.setup.steps[0].run)).not.toThrow();
  } finally {
    if (dirname(realpathSync(dir)) === root && basename(dir).startsWith('gonglun-journal-test-')) rmSync(dir,{recursive:true,force:true});
  }
});
