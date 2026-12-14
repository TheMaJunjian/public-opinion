import { describe, expect, it } from 'vitest';
import type { ModerationSummary } from '@gonglun/core';
import { maskedHomeMessages } from '../pages/workbench/projections/maskedHomeMessages';
import type { DemoEdge, DemoMessage } from '../utils/modelBridge';

function rejected(messageId: string, revision = 1): ModerationSummary {
  return { messageId, revision, caseId: 'case', status: 'rejected', fee: 6, deposit: 10, pass: 0,
    reject: 30, reviewerCount: 3, releaseAt: null, finalized: true };
}
function card(id: string, fields: Partial<DemoMessage> = {}): DemoMessage {
  return { id, kind: 'normal', author: '用户', content: '', createdAt: '2026-01-01', revision: 1,
    restricted: true, moderation: rejected(id), ...fields };
}
const unit = (messageId: string) => ({ messageId, selection: { kind: 'whole' as const } });
const edge = (a: string, b: string, relationMessageId: string): DemoEdge => ({
  from: unit(a), to: unit(b), relationMessageId, id: 'arc', relationType: 'reply', relationLabel: '回复',
});
const index = (rows: DemoMessage[]) => new Map(rows.map(row => [row.id, row]));

describe('home message masks', () => {
  it('keeps readable, uncertain, multiple-cause and wrong-version cards and never aggregates just one', () => {
    const source = { messageId: 'x', revision: 2 };
    const rows = [card('only'), card('readable', { restricted: false }), card('unknown', { moderation: undefined }),
      card('changed', { revision: 2 }), card('appeal', { moderation: { ...rejected('appeal'), status: 'appeal' } }),
      card('multiple', { restrictedReviewTargets: [source, { messageId: 'y', revision: 1 }] }),
      card('stale', { restrictedReviewTargets: [source], restrictedReviewSummaries: [rejected('x')] }),
      card('pending', { restrictedReviewTargets: [source], restrictedReviewSummaries: [{ ...rejected('x', 2), status: 'pending' }] })];
    expect(maskedHomeMessages(rows, index(rows), [], [], new Set())).toBeUndefined();
    const extra = card('child', { restrictedReviewTargets: [source], restrictedReviewSummaries: [rejected('x', 2)] });
    const all = [...rows, extra];
    expect(maskedHomeMessages(all, index(all), [], [], new Set())).toEqual({
      rows: rows.slice(1), count: 2, direct: 1, sources: [{ messageId: 'only', revision: 1, count: 1 }, { ...source, count: 1 }],
    });
  });
  it('protects linked, selected and already hidden cards independently of the viewport', () => {
    const rows = ['isolated', 'from', 'to', 'relation', 'projected', 'external', 'selected', 'hidden', 'another'].map(id => card(id));
    const catalog = index([...rows, card('offscreen', { sourceMessageId: 'external' })]);
    const result = maskedHomeMessages(rows, catalog, [edge('from', 'to', 'relation')], [edge('outside', 'projected', 'other')],
      new Set(['selected']), new Set(['hidden']));
    expect(result?.rows).toEqual(rows.slice(1, -1));
    expect(result?.direct).toBe(2);
    expect(catalog.size).toBe(rows.length + 1);
    expect(rows).toHaveLength(9);
  });
  it('keeps different source versions distinct even when the entire canvas is covered', () => {
    const rows = [1, 1, 2].map((revision, i) => card(String(i), {
      restrictedReviewTargets: [{ messageId: 'source', revision }], restrictedReviewSummaries: [rejected('source', revision)],
    }));
    expect(maskedHomeMessages(rows, index(rows), [], [], new Set())).toEqual({
      rows: [], count: 3, direct: 0, sources: [{ messageId: 'source', revision: 1, count: 2 }, { messageId: 'source', revision: 2, count: 1 }],
    });
  });
});
