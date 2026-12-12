import { readFileSync } from 'node:fs';
import { findPointJournal, type GitEvidenceRequest } from '../../packages/core/src/git-points-audit.js';
import { centralJournalBody, serviceOrigin } from '../../packages/core/src/git-live.js';
import { pointsLabel, positiveId } from '../../packages/core/src/git-points.js';

/** The owner binds this repository to exactly one accounting authority. */
export async function runPointsWorkflow() {
  const env = process.env;
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH!, 'utf8'));
  const repo = env.GITHUB_REPOSITORY!, token = env.GH_TOKEN!, repositoryId = event.repository?.id;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !positiveId(repositoryId) || !token ||
      env.GITHUB_REF !== 'refs/heads/' + event.repository.default_branch) throw new Error('Use the default branch workflow');
  const api = 'https://api.github.com/repos/' + repo;
  const headers = {Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json'};
  const origin=serviceOrigin(env.GONGLUN_PUBLIC_ORIGIN??'');
  const http = (path: string, body?: unknown, method=body===undefined?'GET':'POST') => fetch(api + path, {headers, redirect: 'error',
    method, ...(body !== undefined && {body: JSON.stringify(body)})});
  const label = await http('/labels/' + pointsLabel);
  if (label.status === 404) {
    const made = await http('/labels', {name: pointsLabel, color: '236734', description: '公论仓库贡献点计时记录'});
    if (!made.ok && !(made.status === 422 && (await http('/labels/' + pointsLabel)).ok)) throw new Error('Cannot create the points label');
  } else if (!label.ok) throw new Error('Cannot read the points label');
  const request: GitEvidenceRequest = async path => {
    const response = await http(path);
    if (!response.ok) throw new Error('Cannot read the points journal');
    return {response, data: await response.json()};
  };
  const prior=await findPointJournal(request,repositoryId,new AbortController().signal);
  if(prior?.service){
    if(prior.service.origin!==origin)throw new Error('Existing repository ledger is bound to a different service');
    return;
  }
  const body=centralJournalBody(repositoryId,{origin,since:new Date(label.headers.get('date')??Date.now()).toISOString(),legacy:!!prior});
  if(prior){
    const updated=await http('/issues/'+prior.journal,{body},'PATCH');
    if(!updated.ok)throw new Error('Cannot upgrade repository accounting');
    return;
  }
  const created = await http('/issues', {title: '公论仓库贡献点', body, labels: [pointsLabel]});
  if (created.status !== 201) throw new Error('Cannot create the points journal');
}
