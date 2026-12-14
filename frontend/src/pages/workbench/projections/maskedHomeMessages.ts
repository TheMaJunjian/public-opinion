import type { ReviewContext } from '@gonglun/core';
import type { DemoEdge, DemoMessage } from '../../../utils/modelBridge';

/** Only a server mask with a known rejected revision qualifies. A viewer's
 * own vote can cover an otherwise readable body, which must stay expandable. */
function rejectedSource(message: DemoMessage): ReviewContext | undefined {
  if (!message.restricted || message.kind !== 'normal' || message.restrictedStance || message.relationType ||
      message.parts?.some(part => part.type === 'relation')) return;
  const own = message.moderation;
  const sources = message.restrictedReviewTargets ?? [];
  if (sources.length > 1) return;
  const address = sources[0] ?? own;
  if (!address || !address.messageId || !Number.isSafeInteger(address.revision) || address.revision < 1) return;
  if (address.messageId === message.id) {
    if (own?.messageId === message.id && own.status === 'rejected' &&
        own.revision === address.revision && own.revision === (message.revision ?? 1))
      return { messageId: message.id, revision: own.revision };
  } else if (message.restrictedReviewSummaries?.some(summary => summary.messageId === address.messageId &&
    summary.revision === address.revision && summary.status === 'rejected')) return address;
}

/** Presentation only. Use the full loaded graph, including suppressed links
 * and references outside the current window. Never rewrite an edge or an ID. */
export function maskedHomeMessages(rows: DemoMessage[], catalog: ReadonlyMap<string, DemoMessage>,
  edges: DemoEdge[], projected: DemoEdge[], protectedIds: ReadonlySet<string>, hidden?: ReadonlySet<string>) {
  const candidates = new Map<string, ReviewContext>();
  for (const row of rows) {
    const source = rejectedSource(row);
    if (source && !protectedIds.has(row.id) && !hidden?.has(row.id)) candidates.set(row.id, source);
  }
  if (candidates.size < 2) return;
  for (const links of [edges, projected]) for (const edge of links) {
    candidates.delete(edge.from.messageId);
    candidates.delete(edge.to.messageId);
    candidates.delete(edge.relationMessageId);
  }
  for (const row of catalog.values()) {
    if (candidates.size < 2) return;
    if (row.sourceMessageId || row.sourceRefs?.length || row.targetRefs?.length || row.declaredTargetRefs?.length ||
        row.joinInfo || row.settlementTargetId) candidates.delete(row.id);
    if (row.sourceMessageId) candidates.delete(row.sourceMessageId);
    for (const ref of row.sourceRefs ?? []) candidates.delete(ref.messageId);
    for (const refs of [row.targetRefs, row.declaredTargetRefs]) for (const ref of refs ?? []) {
      candidates.delete(ref.kind === 'relation' ? ref.relationId : ref.messageId);
      if (ref.reference) candidates.delete(ref.reference.messageId);
    }
    if (row.joinInfo) {
      candidates.delete(row.joinInfo.containerId);
      for (const id of row.joinInfo.targetIds) candidates.delete(id);
    }
    if (row.settlementTargetId) candidates.delete(row.settlementTargetId);
    for (const part of row.parts ?? []) if (part.type === 'relation') {
      for (const bindings of Object.values(part.roles)) for (const { reference } of bindings) candidates.delete(reference.messageId);
    }
  }
  if (candidates.size < 2) return;
  const sources = new Map<string, ReviewContext & { count: number }>();
  let direct = 0;
  for (const [id, source] of candidates) {
    if (id === source.messageId) direct++;
    const key = JSON.stringify([source.messageId, source.revision]);
    const previous = sources.get(key);
    if (previous) previous.count++;
    else sources.set(key, { messageId: source.messageId, revision: source.revision, count: 1 });
  }
  return { rows: rows.filter(row => !candidates.has(row.id)), count: candidates.size, direct,
    sources: [...sources.values()].sort((a, b) => b.count - a.count) };
}
