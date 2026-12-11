import { findPointJournal, GitPointAudit, type GitEvidenceRequest, type PointCheckpoint } from '../../packages/core/src/git-points-audit.js';
import { pointsLabel, type GitPointsPolicy } from '../../packages/core/src/git-points.js';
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
  const audit = new GitPointAudit(policy, repository, request);
  const book = await audit.refresh(signal, true, prior?.checkpoint);
  return {policy, checkpoint: audit.checkpoint, batches: book.paid.get(issue)};
}
