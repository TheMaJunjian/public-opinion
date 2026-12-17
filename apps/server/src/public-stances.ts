import type { Store } from './db.js';
import { visiblePreviews } from './feed.js';
import { inaccessibleReferences } from './moderation-visibility.js';

// Exclude automatic self-stakes, excerpts, components and alternate readings.
// Pick the latest executed side BEFORE applying visibility or the page cursor.
// A hidden or newer decision must never make an old one current again.
export const whole = (alias: string) => `${alias}."wholeComponent"=1 AND ${alias}."targetPartId" IS NULL
  AND ${alias}."sourceId"<>${alias}."targetId"`;
export const currentFor = (alias: string, author: string) => `SELECT ${alias}.* FROM display_stances ${alias}
  WHERE ${alias}."targetId"=s."targetId" AND ${alias}."targetRevision"=s."targetRevision"
  AND ${alias}."authorId"=${author} AND ${whole(alias)}
  ORDER BY ${alias}.sequence DESC,${alias}."sourceId" DESC LIMIT 1`;
export const original = (alias: string) => `COALESCE(${alias}.context->>'kind','UNKNOWN') IN ('UNKNOWN','MESSAGE')
  AND COALESCE(${alias}.context #> '{version,corrections}','[]'::jsonb)='[]'::jsonb`;

/** The contact card and the discussion directory share the same proof checks. */
export async function publicEvidence(store: Store, viewer: string | undefined, messages: string[], stances: string[], links: string[] = []) {
  const { previews, blocked } = await visiblePreviews(store, viewer, messages, [...stances, ...links], 'published');
  // A stance executes on first publication, even if its source is edited later.
  const hidden = await inaccessibleReferences(store, [...new Set(stances)].map(id => ({ id, revision: 1 })), undefined);
  const visible = (sourceId: string) => !blocked.has(sourceId) && !hidden.has(JSON.stringify([sourceId, 1]));
  return { previews, blocked, visible };
}
