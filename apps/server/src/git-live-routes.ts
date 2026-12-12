import express, {type Request, type Response} from 'express';
import { z } from 'zod';
import { serviceOrigin, verifiedGitPublication } from '@gonglun/core';
import { DomainError, type Store } from './db.js';
import { GitLiveStore } from './git-live-store.js';
import { GitLiveAccess, type GitRoomAccess } from './git-live-access.js';
import { GitRoomStreams } from './git-live-stream.js';

const number = z.coerce.number().int().safe().positive();
const after = z.coerce.number().int().safe().nonnegative().default(0);
const part = z.string().regex(/^[a-z\d_-][a-z\d._-]{0,99}$/i);

export function createGitLiveRouter(store: Store, readOnlyRehearsal = false) {
  const router = express.Router(), ledger = new GitLiveStore(store, readOnlyRehearsal);
  const streams = new GitRoomStreams((repo, issue, cursor) => ledger.messages(repo, issue, cursor), (repo, issue) => ledger.tail(repo,issue));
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
      const ctx = await repository(req, true);
      res.json({repositoryId:ctx.policy.repositoryId, since:ctx.policy.service.since,
        rooms:await ledger.archiveRooms(ctx.policy.repositoryId, after.parse(req.query.after))});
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
        const ctx = await access.room(await repository(req, false), number.parse(req.params.issue));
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
    const input = z.object({session:z.string().uuid(), action:z.enum(['start','tick','stop'])}).strict().parse(req.body);
    res.json(await ledger.usage(ctx.policy, member(ctx).id, input.session, input.action));
  });
  route('get', '/history', async (ctx, req, res) => {
    res.json(await ledger.history(ctx.policy.repositoryId, member(ctx).id, number.parse(req.query.page)));
  });
  route('get', '/receipt', async (ctx, req, res) => {
    res.json(await ledger.receipt(ctx.policy.repositoryId, member(ctx).id, z.string().max(100).parse(req.query.id)) ?? null);
  });
  route('post', '/messages', async (ctx, req, res) => {
    const user = member(ctx);
    if (!req.body || Array.from(JSON.stringify(req.body)).length > 65536) throw new DomainError('本次发言连同签名最多 65,536 个字符。', 413);
    const carrier = 'https://github.com/' + ctx.repository + '/issues/' + ctx.issue;
    const delta = await verifiedGitPublication(req.body, ctx.scope, carrier, user.id);
    if (!delta) throw new DomainError('无法验证发言的签名、费用或所属讨论。', 400);
    const receipt = await ledger.settle(ctx.policy, ctx.issue, {actor:user.id, login:user.login, comment:0, delta}, new Date().toISOString());
    if (receipt.accepted) streams.wake(ctx.policy.repositoryId, ctx.issue);
    res.json(receipt);
  });
  const read: Handler = async (ctx, req, res) => {
    res.json(await ledger.messages(ctx.policy.repositoryId, ctx.issue, after.parse(req.query.after)));
  };
  route('get', '/messages', read);
  route('get', '/events', async (ctx, req, res) => {
    streams.subscribe(ctx.policy.repositoryId, ctx.issue, after.parse(req.query.after), ctx.expires, res);
  });
  return {router, close:() => streams.close()};
}
