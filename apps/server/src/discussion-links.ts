import type { DiscussionLink, DiscussionParent } from '@gonglun/core';
import { primaryRelationSql, isReviewDiscussionSql } from './display-dependencies.js';

export interface Edge {
  id: string; sequence: number; source: string; target: string; relation: DiscussionLink;
  invitation: DiscussionParent['invitation'] | null;
}

// refs indexes both ends. Only a source author's explicit, unambiguous link
// between current whole messages may turn a standalone feed card into a reply.
// Partial quotes, historical versions and review threads stay in the workbench.
export function edgeSql(direction: 'source' | 'target' | 'relation', { otherAuthorsOnly = false } = {}) {
  return `WITH links AS MATERIALIZED (
    SELECT r."targetId" AS anchor,m.id,m."authorId",m.sequence,m.body,${primaryRelationSql('m')} AS action
    FROM refs r JOIN messages m ON m.id=r."sourceId"
    WHERE r."${direction === 'relation' ? 'sourceId' : 'targetId'}"=ANY($1::text[]) AND m."authorId"<>'system'
      AND EXISTS(SELECT 1 FROM refs other WHERE other."sourceId"=m.id AND other."targetId"<>r."targetId")
      AND NOT ${isReviewDiscussionSql('m')}
  )
  SELECT l.id,l.sequence,s.id AS source,t.id AS target,s."authorId",
    CASE WHEN l.action #> '{roles,invitation}' IS NOT NULL THEN
      (SELECT jsonb_build_object('id',e."invitationId",'action',e.action) FROM invitation_events e
        WHERE e.id=l.id AND e.action IN ('answer','supplement')) END AS invitation,
    ${direction !== 'target' ? `(l.body::jsonb->>'revision')::integer AS revision,` : ''}
    CASE WHEN l.action->>'relation'='reply' AND s."authorId"=t."authorId" AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(l.body::jsonb->'parts') p
      WHERE p->>'type'='data' AND p #>> '{value,discussionNote}'='recap'
    ) THEN 'recap' ELSE l.action->>'relation' END AS relation
  FROM links l
  CROSS JOIN LATERAL (SELECT l.action #> '{roles,source,0,reference}' AS src,
                             l.action #> '{roles,target,0,reference}' AS dst) a
  JOIN feed_entries s ON s.id=a.src->>'messageId' AND s."authorId"=l."authorId"
  JOIN feed_entries t ON t.id=a.dst->>'messageId' AND t.id<>s.id
  WHERE l.anchor=${direction === 'source' ? 's' : 't'}.id
    ${otherAuthorsOnly ? 'AND s."authorId"<>t."authorId"' : ''}
    AND l.action->>'relation' IN ('reply','reference','annotation','agree','disagree')
    AND jsonb_array_length(l.action #> '{roles,source}')=1 AND jsonb_array_length(l.action #> '{roles,target}')=1
    AND (a.src->>'revision' IS NULL OR a.src->>'revision'=s.revision::text)
    AND (a.dst->>'revision' IS NULL OR a.dst->>'revision'=t.revision::text)
    AND NOT (a.src ?| array['partId','memberId','range','path'] OR a.dst ?| array['partId','memberId','range','path'])
    AND COALESCE(a.src #>> '{context,kind}','MESSAGE')='MESSAGE'
    AND COALESCE(a.dst #>> '{context,kind}','MESSAGE')='MESSAGE'
    AND COALESCE(a.src #> '{context,version,corrections}','[]'::jsonb)='[]'::jsonb
    AND COALESCE(a.dst #> '{context,version,corrections}','[]'::jsonb)='[]'::jsonb`;
}
