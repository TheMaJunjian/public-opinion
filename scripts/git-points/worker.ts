import { readFileSync } from 'node:fs';
import { findPointJournal, journalBody, type GitEvidenceRequest } from '../../packages/core/src/git-points-audit.js';
import { pointsLabel, positiveId } from '../../packages/core/src/git-points.js';

/** Setup only creates the shared Issue. Balances and publication decisions belong to the reader. */
export async function runPointsWorkflow() {
  const env = process.env;
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH!, 'utf8'));
  const repo = env.GITHUB_REPOSITORY!, token = env.GH_TOKEN!, repositoryId = event.repository?.id;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !positiveId(repositoryId) || !token ||
      env.GITHUB_REF !== 'refs/heads/' + event.repository.default_branch) throw new Error('Use the default branch workflow');
  const api = 'https://api.github.com/repos/' + repo;
  const headers = {Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json'};
  const http = (path: string, body?: unknown) => fetch(api + path, {headers, redirect: 'error',
    method: body === undefined ? 'GET' : 'POST', ...(body !== undefined && {body: JSON.stringify(body)})});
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
  if (await findPointJournal(request, repositoryId, new AbortController().signal)) return;
  const created = await http('/issues', {title: '公论贡献点计时记录', body: journalBody(repositoryId), labels: [pointsLabel]});
  if (created.status !== 201) throw new Error('Cannot create the points journal');
}
