import express, {type Request, type Response} from 'express';
import { z } from 'zod';
import { pointUuid, serviceOrigin, verifiedGitPublication } from '@gonglun/core';
import { DomainError, type Store } from './db.js';
import { GitLiveStore } from './git-live-store.js';
import { GitLiveAccess, type GitRoomAccess } from './git-live-access.js';
import { GitRoomStreams } from './git-live-stream.js';
import { GitDisplayPages } from './git-live-pages.js';

const number = z.coerce.number().int().safe().positive();
const after = z.coerce.number().int().safe().nonnegative().default(0);
const part = z.string().regex(/^[a-z\d_-][a-z\d._-]{0,99}$/i);
const hex = z.string().regex(/^[a-f0-9]{64}$/);
const archiveProof = z.object({tail:number, digest:hex, seal:hex}).strict();
const usageReport = z.object({session:z.string().regex(pointUuid), action:z.enum(['start','tick','stop'])}).strict();
const receiptId = z.string().max(100);

export function createGitLiveRouter(store: Store, readOnlyRehearsal = false) {
  const router = express.Router(), ledger = new GitLiveStore(store, readOnlyRehearsal);
  const capacity=process.env.GONGLUN_GIT_STREAM_LIMIT?.trim();
  const limit = capacity ? after.parse(capacity) : Infinity;
  const streams = new GitRoomStreams((repo, issue, cursor) => ledger.messages(repo, issue, cursor), (repo, issue) => ledger.tail(repo,issue), ledger, limit);
  const pages = new GitDisplayPages(ledger);
  const access = new GitLiveAccess(ledger);
  function repository(req: Request, archive: boolean) {
    const name = [part.parse(req.params.owner), part.parse(req.params.repository)].join('/').toLowerCase();
    const auth = req.get('authorization') ?? '';
    if (auth && !/^Bearer [^\s]{1,1024}$/.test(auth)) throw new DomainError('无效的 GitHub 凭证。', 401);
    const origin = serviceOrigin(process.env.GONGLUN_PUBLIC_ORIGIN || req.protocol + '://' + req.get('host'));
    return access.repository(name, auth.slice(7), origin, archive);
  }
  router.get('/:owner/:repository/archive-index', async (req, res, next) => {
    try {
      const ctx = await repository(req, true), id=ctx.policy.repositoryId, cursor=after.parse(req.query.after);
      res.json({repositoryId:id, since:ctx.policy.service.since, rooms:req.query.proofs === '1'
        ? await ledger.archive.rooms(id,cursor) : await ledger.archiveRooms(id,cursor)});
    } catch (error) { next(error); }
  });
  router.get('/:owner/:repository/:issue/archive-proof', async (req,res,next) => {
    try {
      const ctx=await repository(req,true);
      res.json(await ledger.archive.proof(ctx.policy.repositoryId,number.parse(req.params.issue),number.parse(req.query.at)));
    } catch (error) { next(error); }
  });
  router.post('/:owner/:repository/:issue/archive-conflict',async (req,res,next) => {
    try {
      if (readOnlyRehearsal) throw new DomainError('当前数据库为只读模式。',503);
      const proof=archiveProof.parse(req.body);
      const ctx=await repository(req,true);
      res.json(await ledger.archive.report(ctx.policy.repositoryId,number.parse(req.params.issue),proof));
    } catch (error) { next(error); }
  });
  router.get('/:owner/:repository/:issue/archive', async (req, res, next) => {
    try {
      const ctx = await repository(req, true);
      // Already accepted records remain archivable if the organizer later removes an Issue.
      res.json(await ledger.messages(ctx.policy.repositoryId, number.parse(req.params.issue), after.parse(req.query.after)));
    } catch (error) { next(error); }
  });
  type Handler = (ctx: GitRoomAccess, req: Request, res: Response) => Promise<void>;
  function route(method: 'get'|'post', path: string, handler: Handler) {
    router[method]('/:owner/:repository/:issue' + path, async (req, res, next) => {
      try {
        const repo = await repository(req, false);
        if (res.destroyed || res.closed) return;
        const ctx = await access.room(repo, number.parse(req.params.issue));
        if (res.destroyed || res.closed) return;
        await handler(ctx, req, res);
      } catch (error) { next(error); }
    });
  }
  function member(ctx: GitRoomAccess) {
    if (!ctx.user || !ctx.member) throw new DomainError('请使用已加入仓库的 GitHub 成员账号。', 403);
    return ctx.user;
  }
  route('get', '/wallet', async (ctx, _req, res) => {
    res.json({member:ctx.member, account:ctx.user ? await ledger.account(ctx.policy.repositoryId, ctx.user.id) : undefined});
  });
  route('post', '/usage', async (ctx, req, res) => {
    const input = usageReport.parse(req.body);
    res.json(await ledger.usage(ctx.policy, member(ctx).id, input.session, input.action));
  });
  route('get', '/history', async (ctx, req, res) => {
    res.json(await ledger.history(ctx.policy.repositoryId, member(ctx).id, number.parse(req.query.page)));
  });
  route('get', '/receipt', async (ctx, req, res) => {
    res.json(await ledger.receipt(ctx.policy.repositoryId, member(ctx).id, receiptId.parse(req.query.id)) ?? null);
  });
  route('post', '/messages', async (ctx, req, res) => {
    const user = member(ctx);
    if (!req.body || Array.from(JSON.stringify(req.body)).length > 65536) throw new DomainError('本次发言连同签名最多 65,536 个字符。', 413);
    const carrier = 'https://github.com/' + ctx.repository + '/issues/' + ctx.issue;
    const delta = await verifiedGitPublication(req.body, ctx.scope, carrier, user.id);
    if (!delta) throw new DomainError('无法验证发言的签名、费用或所属讨论。', 400);
    const receipt = await ledger.settle(ctx.policy, ctx.issue, {actor:user.id, login:user.login, comment:0, delta}, new Date().toISOString());
    if (receipt.accepted) {
      pages.invalidate(ctx.policy.repositoryId,ctx.issue);
      streams.localWrite(ctx.policy.repositoryId, ctx.issue);
    }
    res.json(receipt);
  });
  const read: Handler = async (ctx, req, res) => {
    const repo=ctx.policy.repositoryId, cursor=after.parse(req.query.after);
    if (req.query.compact === '1') {
      const page = await pages.get(repo, ctx.issue, cursor, req.query.poll === '1', req.acceptsEncodings('gzip', 'identity') === 'gzip');
      res.type('json').vary('Accept-Encoding');
      if (page.gzip) res.set('Content-Encoding', 'gzip');
      res.set('Content-Length', String(page.buffer.byteLength)).end(page.buffer);
    } else res.json(await ledger.messages(repo,ctx.issue,cursor));
  };
  route('get', '/messages', read);
  route('get', '/events', async (ctx, req, res) => {
    streams.subscribe(ctx.policy.repositoryId, ctx.issue, after.parse(req.query.after), ctx.expires, res, req.query.compact === '1',
      ctx.isPublic ? access.renewPublic(ctx) : undefined);
  });
  return {router, close:() => streams.close()};
}
