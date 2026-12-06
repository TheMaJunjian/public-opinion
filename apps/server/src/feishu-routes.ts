import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireCsrf } from './auth.js';
import { DomainError, type Store } from './db.js';
import { feishuConfig, feishuSource, FeishuStore } from './feishu-store.js';
import { registeredFeishuGrant, withFeishuInitialization } from './feishu-initialization.js';

const open = feishuSource.extend({initialize:z.boolean().optional(), privateMeeting:z.boolean().optional()})
  .refine(value => !value.privateMeeting || (value.initialize && !!value.invite), '创建专属讨论需要邀请码');
const readPage = feishuSource.extend({cursor:z.string().min(1).max(4096).nullish()});
const append = feishuSource.extend({delta:z.unknown()});

export function createFeishuRouter(store: Store) {
  const router = Router();
  const config = feishuConfig(process.env);
  const database = config && new FeishuStore(config, fetch, source => registeredFeishuGrant(store, source));
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  router.get('/status', (_req, res) => { res.json({enabled:!!database}); });
  if (!database) {
    router.use((_req, _res, next) => next(new DomainError('本站尚未配置飞书会议存储。', 503, 'FEISHU_NOT_CONFIGURED')));
    return router;
  }
  const session = <T,>(run: (req: Request, author: {id:string; name:string}) => Promise<T>) =>
    (req: Request, res: Response, next: NextFunction) => {
      void store.read(() => requireCsrf(store, req)).then(({user}) => run(req, user))
        .then(result => res.json(result)).catch(next);
    };
  router.post('/meeting/open', session((req, author) => {
    const {initialize, privateMeeting, ...source} = open.parse(req.body);
    if (initialize && (!source.invite || privateMeeting)) {
      return withFeishuInitialization(store, source, journal => database.openOrInitialize(source, author, journal, privateMeeting));
    }
    return database.open(source, author);
  }));
  router.post('/meeting/read', session(req => {
    const {cursor, ...source} = readPage.parse(req.body);
    return database.read(source, cursor).then(page => ({ ...page, integrity: 1 }));
  }));
  router.post('/meeting/append', session(async (req, author) => {
    const {delta, ...source} = append.parse(req.body);
    // Independent API workers must agree when different batches share an entry ID.
    // Only validated writes to the same meeting contend, never global ledger writes.
    const saved = await database.append(source, author, delta, save => store.sessionTransaction(async () => {
      const tableKey = JSON.stringify([source.baseToken, source.tableId]);
      await store.db.prepare("SELECT pg_advisory_xact_lock(hashtext('gonglun-feishu'), hashtext($1))").get(tableKey);
      return save();
    }));
    return {delta:saved, integrity:1};
  }));
  return router;
}
