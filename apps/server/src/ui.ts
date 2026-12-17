import { commandReceipt, receiptSchema, stopPendingBatch } from './command-receipts.js';
import { sendExport } from './export-response.js';
import { readingState, markReading, readingUpdateSchema } from './reading-state.js';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { relations, textOf, type Message } from '@gonglun/core';
import { z } from 'zod';
import { currentSession, requireCsrf, requireSession, rotateSigningKey, verifyDeviceSignature } from './auth.js';
import { assertActiveAccount } from './account-access.js';
import { contactCard, contactCursor, contactPage, findContacts, changeBlock, changeContactPolicy } from './contact-cards.js';
import { contactActivity, contactActivityQuery } from './contact-activity.js';
import { policySchema } from './invitation-model.js';
import { invitationCounts, invitationDetail, invitationPage, invitationQuery, invitationTasks, invitationTasksQuery, pageCursor } from './invitation-views.js';
import { DomainError, id, Store } from './db.js';
import { dataOf } from './economy.js';
import { executeBatch, executeCommand, previewBatch } from './ui-commands.js';
import { sendSnapshot } from './snapshot-response.js';
import { windowSnapshot } from './window-snapshot.js';
import { discussionSnapshot } from './discussion-snapshot.js';
import { feedPage, feedQuerySchema, feedRefreshSchema, feedHiddenSchema, feedResponse, hideFeedMessage, latestPage, reducedPage } from './feed.js';
import { discussionQuery, publicFeedQuery, readDiscussion, withDiscussionParents, withNotificationReplies } from './discussion-reader.js';
import { discussionPeople, discussionPeopleQuery } from './discussion-people.js';
import { discussionSearchQuery, searchDiscussions } from './discussion-search.js';
import { measureQueries } from './query-timing.js';
import {bodyVersionSchema} from './reference-schema.js';
import {validateBodyVersion} from './validation.js';
import {assertMessageReadable,sanitizeModeration,withModerationViewer} from './moderation-visibility.js';
import {activitySchema, updateUsagePoints} from './usage-points.js';
import {pointTransactions} from './point-transactions.js';
import { notificationPage, notificationSummary, notificationQuerySchema, notificationSeenSchema, notificationMuteSchema,
    markNotificationsSeen, muteNotifications, notificationRecipients, notificationRecipientsSchema, deleteNotifications, notificationDeleteSchema } from './notifications.js';
import { accountView, allUsers, attentionUsers, relationViewType, messageView, paginate, parentOf, roundView, scopeMessages, snapshot, stakesFor, tagCounts, tagCountsFor, scopeView, userView, viewsFor, type RecordData } from './ui-projections.js';
/** Transport views for the established interaction model. The domain contains messages only. */
export function createUiRouter(store: Store, publish: () => Promise<void>) {
    const router = Router();
    router.post('/points/activity', async (req, res, next) => {
        try {
            const session = await requireCsrf(store, req);
            const progress = await updateUsagePoints(store, session.user.id, activitySchema.parse(req.body));
            res.json(progress);
            if (progress.awarded) await publish().catch(error => console.error('发布贡献点变更失败', error));
        } catch (error) { next(error); }
    });
    router.post('/body-versions/resolve',(req,res,next)=>{
        void store.read(async()=>{const version=bodyVersionSchema.parse(req.body),session=await currentSession(store,req);for(const ref of [version,...version.corrections])await assertMessageReadable(store,ref.messageId,session?.user.id,ref.revision);res.json({message:await validateBodyVersion(store,version)});}).catch(next);
    });
    const get=(path:string,handler:(req:Request,res:Response,next:NextFunction)=>Promise<unknown>)=>
        router.get(path,(req,res,next)=>{void store.read(()=>handler(req,res,next)).catch(next);});
    get('/contacts', async (req, res) => {
        const viewer = (await requireSession(store, req)).user.id;
        const q = z.string().trim().max(100).default('').parse(req.query.q);
        res.json({ people: await findContacts(store, viewer, q) });
    });
    get('/contacts/:id', async (req, res) => {
        res.json(await contactPage(store, res.locals.reviewViewer, req.params.id!, contactCursor.parse(req.query.cursor)));
    });
    get('/contacts/:id/identity', async (req, res) => {
        const { id, username } = await contactCard(store, undefined, req.params.id!);
        res.json({ id, username });
    });
    get('/contacts/:id/activity', async (req, res) => {
        res.json(await contactActivity(store, res.locals.reviewViewer, req.params.id!, contactActivityQuery.parse(req.query)));
    });
    router.post('/contacts/:setting(policy|block)', async (req, res, next) => {
        try {
            const session = await requireCsrf(store, req);
            await verifyDeviceSignature(store, req, session);
            const viewer = session.user.id;
            res.json(await store.transaction(async () => {
                await assertActiveAccount(store, viewer);
                if (req.params.setting === 'policy') return changeContactPolicy(store, viewer, policySchema.parse(req.body));
                const input = z.object({ userId: z.string().min(1).max(100), blocked: z.boolean() }).strict().parse(req.body);
                return changeBlock(store, viewer, input.userId, input.blocked);
            }));
        } catch (error) { next(error); }
    });
    get('/invitation-tasks', async (req, res) => {
        const viewer = (await requireSession(store, req)).user.id;
        const { cursor } = invitationTasksQuery.parse(req.query);
        res.set('Cache-Control', 'private, no-store').json(await invitationTasks(store, viewer, cursor));
    });
    get('/invitations', async (req, res) => {
        res.json(await invitationPage(store, invitationQuery.parse(req.query), res.locals.reviewViewer));
    });
    get('/invitations/:id', async (req, res) => {
        res.json(await invitationDetail(store, req.params.id!, res.locals.reviewViewer, pageCursor.parse(req.query.before)));
    });
    get('/invitation-counts', async (req, res) => {
        const ids = z.array(z.string().min(1).max(100)).min(1).max(100)
            .parse(Array.isArray(req.query.id) ? req.query.id : [req.query.id]);
        res.json({ counts: await invitationCounts(store, ids, res.locals.reviewViewer) });
    });
    const respondFeed = async(req: Request,res: Response,query: Parameters<typeof feedPage>[2])=>{
        const started = performance.now();
        const measured = await measureQueries(async()=>{
            const session=await requireSession(store,req);
            const page=await withDiscussionParents(store,session.user.id,await feedPage(store,session.user.id,query));
            const visible = res.locals.reviewSanitize ? await res.locals.reviewSanitize(page) : page;
            return feedResponse(visible,query);
        });
        res.set('Cache-Control','private, no-store')
            .set('Server-Timing',`feed;dur=${(performance.now()-started).toFixed(1)}, db;dur=${measured.ms.toFixed(1)};desc="${measured.count} queries"`)
            .type('json').send(JSON.stringify(measured.value));
    };
    get('/feed',async(req,res)=>respondFeed(req,res,feedQuerySchema.parse(req.query)));
    // Guest reads have no account signals, personal state, catalog or write access.
    get('/public-feed',async(req,res)=>withModerationViewer(undefined, async()=>{
        const query=publicFeedQuery.parse(req.query);
        const page=await latestPage(store,undefined,{...query,mode:'latest'});
        res.set('Cache-Control','private, no-store').json(await withDiscussionParents(store,undefined,page));
    }));
    get('/discussion-people', async (req, res) => {
        const viewer = (await currentSession(store, req))?.user.id;
        res.set('Cache-Control', 'private, no-store').json(await discussionPeople(store, viewer, discussionPeopleQuery.parse(req.query)));
    });
    get('/discussion',async(req,res)=>{
        const viewer=(await currentSession(store,req))?.user.id;
        res.set('Cache-Control','private, no-store').json(await readDiscussion(store,viewer,discussionQuery.parse(req.query)));
    });
    // Keep search terms out of URLs and access logs. This read never creates a session or reading mark.
    router.post('/discussion-search',(req,res,next)=>{
        void store.read(async()=>{
            const query=discussionSearchQuery.parse(req.body);
            const viewer=(await currentSession(store,req))?.user.id;
            res.set('Cache-Control','private, no-store').json(await searchDiscussions(store,viewer,query));
        }).catch(next);
    });
    // A bounded read body avoids putting hundreds of retained IDs into a URL.
    router.post('/feed/refresh',(req,res,next)=>{
        void store.read(()=>respondFeed(req,res,feedRefreshSchema.parse(req.body))).catch(next);
    });
    get('/feed/hidden',async(req,res)=>{
        const session=await requireSession(store,req);
        res.set('Cache-Control','private, no-store').json(await reducedPage(store,session.user.id,publicFeedQuery.parse(req.query)));
    });
    router.post('/feed/hidden',async(req,res,next)=>{
        try {
            const session=await requireCsrf(store,req),input=feedHiddenSchema.parse(req.body);
            await store.sessionTransaction(async()=>{
                await assertActiveAccount(store,session.user.id,true);
                await hideFeedMessage(store,session.user.id,input.messageId,input.hidden);
            });
            res.json({ok:true});
        } catch(error){next(error);}
    });
    get('/reading-state',async(req,res)=>{
        const session=await requireSession(store,req);
        res.set('Cache-Control','private, no-store').json({marks:await readingState(store,session.user.id)});
    });
    get('/notifications',async(req,res)=>{
        const session=await requireSession(store,req);
        const page=await notificationPage(store,session.user.id,notificationQuerySchema.parse(req.query));
        res.set('Cache-Control','private, no-store').json(await withNotificationReplies(store,session.user.id,page));
    });
    get('/notifications/summary',async(req,res)=>{
        const session=await requireSession(store,req);
        res.set('Cache-Control','private, no-store').json(await notificationSummary(store,session.user.id));
    });
    get('/notifications/recipients',async(req,res)=>{
        const session=await requireSession(store,req);
        const {ids}=notificationRecipientsSchema.parse({ids:typeof req.query.ids==='string'?req.query.ids.split(','):[]});
        res.set('Cache-Control','private, no-store').json({users:await notificationRecipients(store,ids,session.user.id)});
    });
    router.post('/notifications/seen',async(req,res,next)=>{
        try {
            const session=await requireCsrf(store,req),input=notificationSeenSchema.parse(req.body);
            await store.sessionTransaction(async()=>{await assertActiveAccount(store,session.user.id,true);await markNotificationsSeen(store,session.user.id,input);});
            res.json({ok:true});
        } catch(error){next(error);}
    });
    router.post('/notifications/delete',async(req,res,next)=>{
        try {
            const session=await requireCsrf(store,req),input=notificationDeleteSchema.parse(req.body);
            await store.sessionTransaction(async()=>{await assertActiveAccount(store,session.user.id,true);await deleteNotifications(store,session.user.id,input);});
            res.json({ok:true});
        } catch(error){next(error);}
    });
    router.post('/notifications/mute',async(req,res,next)=>{
        try {
            const session=await requireCsrf(store,req),input=notificationMuteSchema.parse(req.body);
            await store.sessionTransaction(async()=>{await assertActiveAccount(store,session.user.id,true);await muteNotifications(store,session.user.id,input.targetId,input.muted);});
            res.json({ok:true});
        } catch(error){next(error);}
    });
    router.post('/reading-state',async(req,res,next)=>{
        try {
            const session=await requireCsrf(store,req),{marks}=readingUpdateSchema.parse(req.body);
            const saved=await store.sessionTransaction(async()=>{await assertActiveAccount(store,session.user.id,true);return markReading(store,session.user.id,marks);});
            res.set('Cache-Control','private, no-store').json({marks:saved});
        } catch(error){next(error);}
    });
    router.post('/snapshot/query', (req, res, next) => {
        void store.read(async () => sendSnapshot(req, res, () => windowSnapshot(store, req.body))).catch(next);
    });
    router.post('/snapshot/discussion', (req, res, next) => {
        void store.read(async () => {
            const session = await requireSession(store, req);
            await sendSnapshot(req, res, () => discussionSnapshot(store, req.body, session.user.id));
        }).catch(next);
    });
    get('/snapshot', async (req, res, next) => { try {
        await sendSnapshot(req, res, async () => snapshot(store, String(req.query.parent ?? 'root'), req.query, (await currentSession(store, req))?.user.id));
    }
    catch (e) {
        next(e);
    } });
    get('/scope', async (req, res, next) => { try {
        res.json((await scopeView(store, String(req.query.parent ?? 'root'))));
    }
    catch (e) {
        next(e);
    } });
    get('/message-context', async (req, res, next) => { try {
        const ids = [...new Set(z.array(z.string().min(1).max(100)).min(1).max(50)
            .parse(Array.isArray(req.query.id) ? req.query.id : [req.query.id]))];
        const messages = await Promise.all(ids.map(id => store.message(id)));
        const views = await viewsFor(store, messages);
        res.json({ messages: views, relations: views.filter(view => view.relationType) });
    }
    catch (error) { next(error); } });
    get('/messages', async (req, res, next) => {
        try {
            let messages = (await scopeMessages(store, String(req.query.parent ?? 'root')));
            if (req.query.sinceUpdatedAt)
                messages = messages.filter(m => m.updatedAt > String(req.query.sinceUpdatedAt) || (m.updatedAt === String(req.query.sinceUpdatedAt) && m.id > String(req.query.sinceId ?? '')));
            const page = paginate(messages, req.query);
            res.json({ ...page, data: (await viewsFor(store, page.data, String(req.query.parent ?? 'root'))) });
        }
        catch (e) {
            next(e);
        }
    });
    get('/relations', async (req, res, next) => { try {
        const page = paginate((await scopeMessages(store, String(req.query.parent ?? 'root'))).filter(m => relations(m).some(r => r.relation !== 'member-of')), req.query);
        res.json({ ...page, data: (await viewsFor(store, page.data, String(req.query.parent ?? 'root'))) });
    }
    catch (e) {
        next(e);
    } });
    get('/attention-users', async (req, res, next) => { try {
        res.json({ data: (await attentionUsers(store, (await scopeMessages(store, String(req.query.parent ?? 'root'))).map(m => m.id))) });
    }
    catch (e) {
        next(e);
    } });
    get('/tag-counts', async (req, res, next) => { try {
        const views=await viewsFor(store,await scopeMessages(store,String(req.query.parent??'root')),String(req.query.parent??'root'));
        res.json({ counts: tagCounts(await sanitizeModeration(store,views)) });
    }
    catch (e) {
        next(e);
    } });
    get('/export', async (req, res, next) => {
        try {
            const parent = z.string().min(1).max(100).parse(req.query.parent ?? 'root');
            const base = req.query.after === undefined ? undefined : {
                sequence: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).parse(req.query.after),
                entryCount: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).parse(req.query.baseCount),
                hash: z.string().regex(/^[a-f0-9]{64}$/).parse(req.query.baseHash),
                regionId: z.string().min(1).max(100).parse(req.query.regionId),
                ledgerId: z.string().min(1).max(100).parse(req.query.ledgerId),
            };
            await sendExport(store, req, res, parent, base);
        }
        catch (e) {
            next(e);
        }
    });
    get('/users', async (req, res) => res.json({ data: (await allUsers(store)) }));
    get('/users/:id', async (req, res, next) => { try {
        res.json((await userView(store, req.params.id)));
    }
    catch (e) {
        next(e);
    } });
    get('/users/:id/messages', async (req, res, next) => { try {
        (await store.user(req.params.id));
        const rows = (await store.db.prepare("SELECT body FROM messages WHERE \"authorId\"=$1 ORDER BY \"createdAt\",id").all(req.params.id)).map(r => JSON.parse(String(r.body)) as Message), page = paginate(rows, req.query);
        res.json({ ...page, data: (await viewsFor(store, page.data)) });
    }
    catch (e) {
        next(e);
    } });
    get('/users/:id/stances', async (req, res, next) => {
        try {
            (await store.user(req.params.id));
            const all = (await store.db.prepare("SELECT body FROM revisions WHERE revision=1 AND (body::jsonb #>> '{authorId}')=$1 ORDER BY position DESC").all(req.params.id)).map(r => JSON.parse(String(r.body)) as Message);
            const scoped = req.query.scopeMessageId ? new Set((await scopeMessages(store, String(req.query.scopeMessageId))).map(m => m.id)) : null;
            const rows = all.filter(m => !scoped || scoped.has(m.id)), stanceRows: RecordData[] = [], tagRows: RecordData[] = [], stakeRows: RecordData[] = [];
            for (const message of rows) {
                const view = (await messageView(store, message)), parent = (await parentOf(store, message.id)), scope = (await scopeView(store, parent)), targets = view.targetRefs.map((r: RecordData) => r.reference.messageId), target = targets[0] ? (await store.message(targets[0])) : null;
                const base = { id: message.id, revision:message.revision, relationMessageId: message.id, scopeMessageId: parent === 'root' ? null : parent, scopeTitle: scope.title, createdAt: message.createdAt, amount: message.spending.wager, targetMessageId: target?.id ?? null, content: target ? textOf(target) : textOf(message) };
                if (['AGREE', 'DISAGREE'].includes(view.relationType ?? ''))
                    stanceRows.push({ ...base, kind: 'relation', type: view.relationType, messageKind: target ? (await messageView(store, target)).kind : 'TEXT', targetRelationType: target ? relationViewType(target) : null });
                if (['TAG', 'RECOMMEND', 'ARCHIVE'].includes(view.relationType ?? ''))
                    tagRows.push({ ...base, kind: 'tag', relationType: view.relationType, label: view.payload.label ?? view.payload.title ?? view.relationType, subType: view.payload.subType ?? null, customLabel: view.payload.customLabel ?? null, amount: message.spending.recommendation });
                if (message.spending.wager)
                    stakeRows.push({ ...base, kind: 'stake', messageId: target?.id ?? message.id, messageKind: target ? (await messageView(store, target)).kind : view.kind });
            }
            const page = Math.max(1, Number(req.query.page) || 1), limit = Math.min(200, Math.max(1, Number(req.query.limit) || 30)), slice = (rows: RecordData[]) => rows.slice((page - 1) * limit, page * limit);
            res.json({ user: { id: req.params.id }, stances: { relations: slice(stanceRows), stakes: slice(stakeRows), tags: slice(tagRows) }, pagination: { page, limit, totalRelations: stanceRows.length, totalStakes: stakeRows.length, totalTags: tagRows.length } });
        }
        catch (e) {
            next(e);
        }
    });
    get('/points/balance', async (req, res, next) => { try {
        res.json((await accountView(store, (await requireSession(store, req)).user.id)));
    }
    catch (e) {
        next(e);
    } });
    get('/points/transactions', async (req, res, next) => {
        try {
            const session = await requireSession(store, req);
            res.json(await pointTransactions(store, session.user.id, req.query));
        }
        catch (e) {
            next(e);
        }
    });
    get('/rules/current', async (_req, res) => { const rules = (await store.rules()), row = (await store.db.prepare("SELECT \"createdAt\" FROM rule_versions WHERE version=$1").get(rules.version)); res.json({ id: `rule-${rules.version}`, version: rules.version, status: 'ACTIVE', description: null, createdAt: row?.createdAt, parameters: { ...rules, protocolFee: rules.protocolFee, registrationBonus: rules.initialGrant, minStakeAmount: 0, relationMinStake: {} } }); });
    get('/messages/:id/stakes', async (req, res, next) => { try {
        (await store.message(req.params.id));
        const value = (await stakesFor(store, [req.params.id]))[req.params.id]!;
        const type = req.query.settlementType;
        if (type === 'TRUTH' || type === 'VALUE') {
            value.pool = value.pools[type];
            value.counts = value.countsByType[type];
            value.stakes = value.stakes.filter((stake: RecordData) => stake.settlementType === type);
        }
        res.json(value);
    }
    catch (e) {
        next(e);
    } });
    get('/messages/:id/rounds', async (req, res, next) => { try {
        (await store.message(req.params.id));
        const rows = (await store.db.prepare("SELECT id FROM rounds WHERE (body::jsonb #>> '{target,messageId}')=$1 OR (body::jsonb #>> '{subjectId}')=$2 ORDER BY position DESC").all(req.params.id, req.params.id)), user = (await currentSession(store, req))?.user.id;
        res.json({ data: (await Promise.all(rows.map(async (row) => (await roundView(store, String(row.id), user))))) });
    }
    catch (e) {
        next(e);
    } });
    get('/rounds/:id', async (req, res, next) => { try {
        res.json((await roundView(store, req.params.id, (await currentSession(store, req))?.user.id)));
    }
    catch (e) {
        next(e);
    } });
    get('/audit-logs', async (req, res, next) => {
        try {
            let messages = req.query.scopeMessageId ? (await scopeMessages(store, String(req.query.scopeMessageId))) : (await scopeMessages(store));
            if (req.query.actorId)
                messages = messages.filter(m => m.authorId === req.query.actorId);
            if (req.query.entityId)
                messages = messages.filter(m => m.id === req.query.entityId || m.parts.some(p => p.type === 'relation' && Object.values(p.roles).flat().some(b => b.reference.messageId === req.query.entityId)));
            let rows = (await Promise.all(messages.reverse().map(async (m) => { const type = relationViewType(m), signature = (await store.db.prepare("SELECT \"publicKey\",signature,payload,\"deviceId\" FROM signatures WHERE \"messageId\"=$1").get(m.id)); return { id: m.id, actorId: m.authorId, actor: (await userView(store, m.authorId)), action: type ? `${type}_CREATED` : 'MESSAGE_CREATED', entityType: 'Message', entityId: m.id, scopeMessageId: (await parentOf(store, m.id)) === 'root' ? null : (await parentOf(store, m.id)), createdAt: m.createdAt, signature, data: { summary: textOf(m) || type, details: { parts: m.parts, spending: m.spending, ruleVersion: m.ruleVersion, programVersion: m.programVersion, revision: m.revision } } }; })));
            if (req.query.action)
                rows = rows.filter(row => row.action === req.query.action);
            if (req.query.entityType)
                rows = rows.filter(row => row.entityType === req.query.entityType);
            res.json(paginate(rows, req.query));
        }
        catch (e) {
            next(e);
        }
    });
    get('/revenue/pool', async (_req, res) => {
        const start = await store.setting<{sequence:number}>('usage-points-start');
        const distributed = (await store.db.prepare("SELECT COALESCE(SUM((p.value::jsonb #>> '{value,total}')::bigint),0) AS n FROM revisions m,jsonb_array_elements(m.body::jsonb -> 'parts') p WHERE m.revision=1 AND (m.body::jsonb->>'sequence')::bigint>$1 AND (p.value::jsonb #>> '{type}')='data' AND (p.value::jsonb #>> '{value,source}')='operations'").get(start.sequence))!;
        const balance = (await store.setting<number>('operating')), totalDistributed = Number(distributed.n);
        res.json({ id: 'local', balance, totalDistributed, totalReceived: balance + totalDistributed, updatedAt: new Date().toISOString() });
    });
    get('/revenue/distributions', async (req, res, next) => {
        try {
            const start = await store.setting<{sequence:number}>('usage-points-start');
            const messages = (await store.db.prepare("SELECT body FROM revisions WHERE revision=1 AND (body::jsonb->>'sequence')::bigint>$1 AND EXISTS(SELECT 1 FROM jsonb_array_elements(body::jsonb -> 'parts') p WHERE (p.value::jsonb #>> '{value,source}')='operations') ORDER BY position DESC").all(start.sequence)).map(r => JSON.parse(String(r.body)) as Message);
            const rows = ((await Promise.all(messages.map(async (m) => { const data = dataOf(m); return (await Promise.all((data.allocations as unknown as RecordData[] ?? []).map(async (a, index) => ({ id: `${m.id}:${index}`, messageId: m.id, userId: a.userId, user: (await userView(store, a.userId)), amount: a.amount, reason: a.reason, messageIds: a.messageIds, createdAt: m.createdAt })))); }))).flat());
            res.json(paginate(rows, req.query));
        }
        catch (e) {
            next(e);
        }
    });
    router.post('/auth/signing-key', async (req, res, next) => { try {
        const session = (await rotateSigningKey(store, req, res));
        res.json({ message: '设备签名密钥已更新', user: session.user, session });
    }
    catch (e) {
        next(e);
    } });
    // An interrupted publication can be checked even after the available
    // balance has dropped to zero. Never replay a command to answer this read.
    get('/commands/receipt', async (req, res) => {
        const { user } = await requireSession(store, req);
        const result = await commandReceipt(store, user.id, receiptSchema.parse(req.query));
        res.set('Cache-Control', 'private, no-store').json(result);
    });
    router.post('/commands/stop', async (req, res, next) => { try {
        const session = await requireCsrf(store, req);
        await verifyDeviceSignature(store, req, session);
        const check = receiptSchema.parse(req.body);
        if (req.get('x-request-id') !== check.requestId) throw new DomainError('请求编号不一致');
        const result = await stopPendingBatch(store, session.user.id, check);
        res.set('Cache-Control', 'private, no-store').json(result);
    } catch (error) { next(error); } });
    router.post('/commands/preview', async (req, res, next) => { try {
        const session = await requireCsrf(store, req);
        await verifyDeviceSignature(store, req, session);
        const input = z.object({ batch: z.unknown(), parents: z.array(z.string().min(1).max(100)).max(20).optional() }).strict().parse(req.body);
        // previewBatch already applied the viewer's moderation rules before
        // rollback; the normal JSON boundary would replace them with live totals.
        res.type('json').send(JSON.stringify(await previewBatch(store, session.user, input.batch, input.parents)));
    } catch (error) { next(error); } });
    router.post('/commands', async (req, res, next) => { try {
        const session = (await requireCsrf(store, req)), signature = (await verifyDeviceSignature(store, req, session));
        const parsed = z.object({ requestId: z.string() }).passthrough().parse(req.body);
        if (req.get('x-request-id') && req.get('x-request-id') !== parsed.requestId)
            throw new DomainError('请求编号不一致');
        const result = (await executeBatch(store, session.user, req.body, signature));
        // The command is already committed. Event delivery can retry on the next
        // poll and must not turn a successful write into a failed command response.
        await publish().catch(error=>console.error('发布消息变更失败',error));
        res.status(201).json(result);
    }
    catch (e) {
        next(e);
    } });
    router.use(async (req, res, next) => { if (req.method !== 'POST' && req.method !== 'PATCH') {
        next();
        return;
    } try {
        const session = (await requireCsrf(store, req)), signature = (await verifyDeviceSignature(store, req, session)), requestId = req.get('x-request-id') ?? id();
        const result = (await executeCommand({ store, user: session.user, requestId, signature }, req.method, req.path, req.body));
        await publish().catch(error=>console.error('发布消息变更失败',error));
        res.status(req.method === 'POST' ? 201 : 200).json(result);
    }
    catch (e) {
        next(e);
    } });
    return router;
}
