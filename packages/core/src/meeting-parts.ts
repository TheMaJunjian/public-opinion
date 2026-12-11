import type { Json, Part, Reference } from './types.js';

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const name = (v: unknown): v is string => typeof v === 'string' && !!v && v.length <= 100;
const integer = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const safeKey = (key: string) => !['__proto__', 'prototype', 'constructor'].includes(key);
const messageId = (v: unknown): v is string => typeof v === 'string' && /^local:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);

function safeJson(value: unknown, depth: number): boolean {
  if (depth > 32) return false;
  if (value === null || ['string', 'boolean'].includes(typeof value)) return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(item => safeJson(item, depth + 1));
  return object(value) && Object.entries(value).every(([key, item]) => safeKey(key) && safeJson(item, depth + 1));
}

function reference(v: unknown): v is Reference {
  if (!object(v) || !messageId(v.messageId) || (v.revision !== undefined && !(integer(v.revision) && v.revision > 0))
    || (v.partId !== undefined && !name(v.partId)) || (v.memberId !== undefined && !name(v.memberId))
    || (v.path !== undefined && !(Array.isArray(v.path) && v.path.every(k => integer(k) || typeof k === 'string' && safeKey(k))))
    || (v.range !== undefined && !(object(v.range) && integer(v.range.start) && integer(v.range.end) && v.range.end > v.range.start))) return false;
  if (v.context === undefined) return true;
  const c = v.context;
  if (!object(c) || !['BODY','MEANING','MESSAGE','CORRECTION','ROUND','UNKNOWN'].includes(String(c.kind))) return false;
  const version = c.version;
  if (version === undefined) return c.kind !== 'BODY' && c.kind !== 'MEANING';
  return object(version) && version.format === 2 && version.messageId === v.messageId && integer(version.revision)
    && Array.isArray(version.corrections) && version.corrections.every(r => object(r) && messageId(r.messageId)
      && integer(r.revision) && (r.kind === 'TEXT' || r.kind === 'MEANING'));
}

/** The parts emitted by LocalDiscussion, excluding local provenance and integrity notices. */
export function isMeetingParts(value: unknown): value is Part[] {
  if (!Array.isArray(value) || !value.length || value.length > 64 || !safeJson(value, 0)) return false;
  const ids = new Set<string>();
  return value.every(p => {
    if (!object(p) || !name(p.id) || ids.has(p.id) || ['local-origin','meeting-integrity'].includes(p.id)) return false;
    ids.add(p.id);
    switch (p.type) {
      case 'text': return typeof p.text === 'string';
      case 'relation': return name(p.relation) && object(p.roles) && Object.values(p.roles).every(bindings =>
        Array.isArray(bindings) && bindings.every(b => object(b) && name(b.id) && reference(b.reference)));
      case 'display': return name(p.relationPartId) && ['row','columns','flow','summary','relation'].includes(String(p.layout))
        && (p.target === undefined || reference(p.target)) && (p.order === undefined || Array.isArray(p.order) && p.order.every(name));
      case 'data': return (p.id === 'data' || p.id === 'membership-history') && object(p.value);
      default: return false;
    }
  });
}

/** Rebind message addresses without replacing a matching string in a user's text or label. */
export function mapMeetingPartReferences(parts: Part[], map: (id: string) => string): Part[] {
  const ref = (r: Reference): Reference => {
    const c = r.context;
    const version = c && 'version' in c && c.version;
    return { ...r, messageId: map(r.messageId), ...(version && { context: { ...c, version: {
      ...version, messageId: map(version.messageId), corrections: version.corrections.map(v => ({ ...v, messageId: map(v.messageId) })),
    } } as Reference['context'] }) };
  };
  return parts.map(p => {
    if (p.type === 'relation') return { ...p, roles: Object.fromEntries(Object.entries(p.roles).map(([role, bindings]) =>
      [role, bindings.map(b => ({ ...b, reference: ref(b.reference) }))])) };
    if (p.type === 'display' && p.target) return { ...p, target: ref(p.target) };
    if (p.type !== 'data' || p.id !== 'membership-history' || !object(p.value)) return p;
    const history = p.value.membershipHistory;
    if (!object(history)) return p;
    const mapped = { ...history };
    for (const key of ['memberId','parentId','previousId','previousParentId']) {
      if (typeof mapped[key] === 'string') mapped[key] = map(mapped[key]);
    }
    return { ...p, value: { ...p.value, membershipHistory: mapped as Json } };
  });
}
