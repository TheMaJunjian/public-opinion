import { findPointJournal, GitPointAudit, type GitEvidenceRequest, type PointCheckpoint } from '../../packages/core/src/git-points-audit.js';
import { pointsLabel, type GitPointsPolicy } from '../../packages/core/src/git-points.js';
import { serviceOrigin } from '../../packages/core/src/git-live.js';
import { createHash } from 'node:crypto';
import type { PaidBatch } from '../../packages/core/src/git-points.js';
export { readDeviceBatch } from '../../packages/core/src/meeting-integrity.js';

export async function readArchivePoints(api: string, repository: string, repositoryId: number, token: string, issue: number,
  prior?: Pick<GitPointsPolicy, 'journal' | 'journalId'> & {checkpoint: PointCheckpoint}) {
  const prefix = api + '/repos/' + repository;
  const headers = {Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json'};
  const signal = new AbortController().signal;
  const label = await fetch(prefix + '/labels/' + pointsLabel, {headers, redirect: 'error', signal});
  if (label.status === 404 && !prior) return;
  if (!label.ok) throw new Error('Cannot verify repository points setup');
  const request: GitEvidenceRequest = async path => {
    const response = await fetch(prefix + path, {headers, redirect: 'error', signal});
    if (!response.ok) throw new Error('Cannot verify repository evidence');
    return {response, data: await response.json()};
  };
  const policy = await findPointJournal(request, repositoryId, signal);
  if (!policy || prior && (prior.journal !== policy.journal || prior.journalId !== policy.journalId))
    throw new Error('Cannot verify repository clock journal');
  if(policy.service){
    const origin=serviceOrigin(process.env.GONGLUN_PUBLIC_ORIGIN??'');
    if(origin!==policy.service.origin)throw new Error('Archive service does not match the repository configuration');
    const credential=process.env.GONGLUN_ARCHIVE_READ_TOKEN;
    const batches:PaidBatch[]=[];
    let after=0;
    for(;;){
      const url=new URL('/api/git-live/'+repository+'/'+issue+'/archive',origin);
      url.searchParams.set('after',String(after));
      const response=await fetch(url,{redirect:'error',headers:credential?{Authorization:'Bearer '+credential}:{}});
      if(!response.ok)throw new Error('Cannot read accepted publications from the repository accounting service');
      const page=await response.json() as (PaidBatch&{seq:number})[];
      if(!Array.isArray(page)||page.length>100)throw new Error('Invalid publication page');
      for(const row of page){if(row.seq!==++after)throw new Error('Invalid publication cursor');batches.push(row);}
      if(page.length<100)break;
    }
    const digest=createHash('sha256').update(JSON.stringify(batches.map(b=>b.delta.entries[0].id))).digest('hex');
    return {policy,checkpoint:{count:batches.length,digest},batches};
  }
  const audit = new GitPointAudit(policy, repository, request);
  const book = await audit.refresh(signal, true, prior?.checkpoint);
  return {policy, checkpoint: audit.checkpoint, batches: book.paid.get(issue)};
}
