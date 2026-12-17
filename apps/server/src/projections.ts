import { contextKey,annotationValueSide, targetInvestmentDimension, organization, referenceKey, relations, type Message, type MessageState, type Reference, type ReferenceContext } from '@gonglun/core';
import type { Store } from './db.js';
import { retiredOrganizationIds } from './retired-organizations.js';
import { valueSubjects } from './value-subjects.js';
export const stanceAuthorIndex = `CREATE INDEX IF NOT EXISTS display_stances_author
    ON display_stances("authorId", sequence DESC) WHERE "wholeComponent"=1 AND "targetPartId" IS NULL AND "sourceId"<>"targetId";`;
/** Execution-time statements survive edits to their source messages and bounded views. */
export async function initializeProjections(store: Store): Promise<void> {
    await store.db.exec(`
        CREATE TABLE IF NOT EXISTS display_stances (
            "sourceId" TEXT PRIMARY KEY,
            "authorId" TEXT NOT NULL,
            "targetId" TEXT NOT NULL,
            "targetRevision" INTEGER NOT NULL,
            "targetKey" TEXT NOT NULL,
            "targetPartId" TEXT,
            context JSONB,
            "wholeComponent" INTEGER NOT NULL,
            side TEXT NOT NULL CHECK (side IN ('pro', 'con')),
            sequence BIGINT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS display_stances_target
            ON display_stances("targetId", "targetRevision", "authorId", md5("targetKey"), sequence DESC, "sourceId" DESC);
        ${stanceAuthorIndex}
    `);
}
/** The caller resolves the complete historical stance chain before executing this once. */
export async function recordStance(store: Store, source: Message, resolved: {
    target: Reference;
    side: 'pro' | 'con';
}): Promise<string> {
    const target: Reference = {
        ...resolved.target,
        revision: resolved.target.revision ?? (await store.message(resolved.target.messageId)).revision,
    };
    const wholeComponent = !target.memberId && !target.path?.length && !target.range;
    await store.db.prepare(`
        INSERT INTO display_stances
            ("sourceId", "authorId", "targetId", "targetRevision", "targetKey", "targetPartId", "wholeComponent", side, sequence,context)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9,$10::jsonb)
        ON CONFLICT ("sourceId") DO NOTHING
    `).run(source.id, source.authorId, target.messageId, target.revision!, referenceKey(target), target.partId ?? null, wholeComponent ? 1 : 0, resolved.side, source.sequence || (await store.latestSequence()) + 1,JSON.stringify(target.context??{kind:'UNKNOWN'}));
    await store.db.prepare('DELETE FROM message_state_checkpoints WHERE "messageId"=$1').run(target.messageId);
    return target.messageId;
}

interface StanceRow {
  context?:ReferenceContext;
  authorId: string;
  targetId: string;
  targetPartId: string | null;
  wholeComponent: number;
  side: 'pro' | 'con';
}
/** Authoritative display state is independent of which relation messages a page includes. */
export async function statesFor(store: Store, ids: string[], loadedMessages?: readonly Message[]): Promise<MessageState[]> {
    const retiredTopics = await retiredOrganizationIds(store);
    const uniqueIds = [...new Set(ids)];
    const loaded = loadedMessages && new Map(loadedMessages.map(message => [message.id, message]));
    const result: MessageState[] = [];
    // Keep query results bounded even when a mutation touches many messages.
    for (let offset = 0; offset < uniqueIds.length; offset += 200) {
        const batch = uniqueIds.slice(offset, offset + 200);
        const placeholders = batch.map((_, index) => `$${index + 1}`).join(',');
        // viewsFor already read these bodies in this transaction. Other callers
        // keep the authoritative lookup; never cache messages across requests.
        const messages = loaded && batch.every(id => loaded.has(id)) ? batch.map(id => loaded.get(id)!)
            : (await store.db.prepare(`SELECT body FROM messages WHERE id IN (${placeholders})`)
                .all(...batch)).map(row => JSON.parse(String(row.body)) as Message);
        const byId = new Map(messages.map(message => [message.id, message]));
        const states = new Map<string, MessageState>(messages.map(message => [message.id, {
                messageId: message.id,
                revision: message.revision,
                suppressed: false,
                supportCount: 0,
                oppositionCount: 0,
                recommendationTotal: relations(message).some(part => targetInvestmentDimension(part.relation)
                    && !((part.id === 'self-stance' || part.id.startsWith('minimum-self-stance-'))
                        && ['agree','disagree'].includes(part.relation) && part.roles.target?.[0]?.reference.messageId === message.id)) ? 0 : message.spending.recommendation,
            }]));
        // A stance executes only on send. Return that original basis even when its
        // source has subsequently been edited; clients can label the older revision.
        // One lookup per bounded batch avoids querying each visible source separately.
        const executions = await store.db.prepare(`
      SELECT "sourceId",revision,"partId",target,side FROM execution_stances
      WHERE "sourceId" IN (${placeholders}) AND revision=1
      ORDER BY "sourceId","partId"
    `).all(...batch);
        for (const execution of executions) {
            const state = states.get(String(execution.sourceId));
            if (!state || state.executedStance)
                continue;
            state.executedStance = {
                partId: String(execution.partId),
                sourceRevision: Number(execution.revision),
                target: JSON.parse(String(execution.target)) as Reference,
                side: execution.side as 'pro' | 'con',
            };
        }
        // Revisions are already available in this read snapshot. Joining their
        // scalar values avoids decoding every target body again for each vote.
        const stances = (await store.db.prepare(`
      SELECT "authorId", "targetId", "targetPartId", "wholeComponent", side,context FROM (
        SELECT stance.*, ROW_NUMBER() OVER (
          PARTITION BY stance."authorId", stance."targetId",
            CASE WHEN stance."wholeComponent"=1 THEN COALESCE(stance."targetPartId",'') ELSE stance."targetKey" END
          ORDER BY stance.sequence DESC, stance."sourceId" DESC
        ) AS position
        FROM display_stances stance
        JOIN unnest($1::text[],$2::integer[]) AS target(id,revision)
          ON target.id = stance."targetId" AND target.revision = stance."targetRevision"
      ) ranked WHERE position = 1 ORDER BY sequence DESC, "sourceId" DESC
    `).all(messages.map(message=>message.id),messages.map(message=>message.revision))) as unknown as StanceRow[];
        const correctionVoters = new Set<string>();
        const correctionIds = new Set<string>();
        for (const stance of stances) {
            const state = states.get(stance.targetId);
            const message = byId.get(stance.targetId);
            if (!state || !message)
                continue;
            const scoped=contextKey(stance.context??{kind:'UNKNOWN'});
            const contexts=state.contextCounts??={},counts=contexts[scoped]??={supportCount:0,oppositionCount:0,recommendationTotal:0};
            if(stance.side==='pro')counts.supportCount++;else counts.oppositionCount++;
            const correction = relations(message).find(part => part.relation === 'correct' || part.relation === 'amend');
            if (correction) {
                // Whole-card and relation-label votes express the same decision;
                // body fragments are separate subjects and do not choose the display.
                if (!stance.wholeComponent || stance.targetPartId !== null && stance.targetPartId !== correction.id) continue;
                correctionIds.add(message.id);
                const voter = JSON.stringify([message.id, stance.authorId]);
                if (correctionVoters.has(voter)) continue;
                correctionVoters.add(voter);
            }
            if (stance.side === 'pro')
                state.supportCount++;
            else
                state.oppositionCount++;
            const group = organization(message) ?? relations(message).find(part => part.relation === 'member-of' && part.roles.member?.length);
            if (stance.side === 'con' && stance.wholeComponent && group
                && (stance.targetPartId === null || stance.targetPartId === group.id))
                state.suppressed = true;
        }
        for (const messageId of correctionIds) {
            const state = states.get(messageId)!;
            state.suppressed = state.oppositionCount > state.supportCount;
        }
        const investments=await store.db.prepare('SELECT "subjectId","settlementType",side,amount,reference FROM stake_positions WHERE "subjectId"=ANY($1::text[])').all(batch);
        const claims=await valueSubjects(store,investments.filter(row=>row.settlementType==='VALUE'&&row.reference).map(row=>row.reference as Reference));
        for(const row of investments){
            const state=states.get(String(row.subjectId));if(!state)continue;
            let reference=row.reference as Reference|null;
            if(row.settlementType==='VALUE'&&reference){
                reference=claims.get(referenceKey(reference))??reference;
            }
            const key=contextKey(reference?.context??{kind:'UNKNOWN'}),scopes=state.contextStakes??={};
            const total=scopes[key]??={truth:{pro:0,con:0},value:{pro:0,con:0}};
            total[row.settlementType==='VALUE'?'value':'truth'][row.side==='pro'?'pro':'con']+=Number(row.amount);
        }
        // Materialize the referenced candidates before inspecting JSON. Without
        // this boundary PostgreSQL may decode the whole messages table per page.
        const recommendations = await store.db.prepare(`
      WITH candidates AS MATERIALIZED (
        SELECT source.body FROM messages source
        WHERE source.id IN (SELECT "sourceId" FROM refs WHERE "targetId"=ANY($1::text[]))
      ) SELECT body FROM candidates WHERE (body::jsonb #>> '{spending,recommendation}')::bigint > 0
    `).all(batch);
        for (const row of recommendations) {
            const source = JSON.parse(String(row.body)) as Message;
            const recommended = new Set(relations(source)
                .filter(part => targetInvestmentDimension(part.relation) === 'VALUE' && annotationValueSide(part) === 'pro')
                .flatMap(part => (part.roles.target ?? []).map(binding => binding.reference))
                .filter(reference => reference.revision === undefined || reference.revision === byId.get(reference.messageId)?.revision)
                .map(reference => reference.messageId));
            for (const targetId of recommended) {
                const state = states.get(targetId);
                // A self-reference must not count the sender's own recommendation spend twice.
                if (state && targetId !== source.id)
                    state.recommendationTotal += source.spending.recommendation;
            }
        }
        const imported=await store.db.prepare('SELECT "messageId",body FROM message_state_checkpoints WHERE "messageId"=ANY($1::text[])').all(batch);
        for(const row of imported) {
            const state=states.get(String(row.messageId));
            if(!state) continue;
            Object.assign(state,row.body);
        }
        const placements = await store.db.prepare(`SELECT a.id,a.disabled,m."sourceId" FROM membership_actions a
            LEFT JOIN memberships m ON m."memberId"=a.body->>'memberId' WHERE a.id=ANY($1::text[])`).all(batch);
        for (const row of placements) {
            const state = states.get(String(row.id));
            if (state) { state.membershipActive = row.sourceId === row.id; if (row.disabled) { state.suppressed = true; state.membershipDisabled = true; } }
        }
        for (const message of messages) {
            const state = states.get(message.id)!;
            if (retiredTopics.has(message.id)) { state.organizationRetired = true; state.suppressed = true; }
            if (relations(message).some(part =>
                part.relation === 'member-of' && part.roles.member?.length && (part.roles.parent?.some(binding => retiredTopics.has(binding.reference.messageId)) || part.roles.member.some(binding => retiredTopics.has(binding.reference.messageId))))) {
                state.membershipDisabled = true; state.membershipActive = false; state.suppressed = true;
            }
        }
        result.push(...batch.flatMap(messageId => states.has(messageId) ? [states.get(messageId)!] : []));
    }
    return result;
}
