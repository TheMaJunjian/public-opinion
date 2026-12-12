import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { positiveId, type PaidBatch } from '../../packages/core/src/git-points.js';
import { serviceOrigin } from '../../packages/core/src/git-live.js';

const root = 'gonglun/live', manifestPath = root + '/index.json';
type Manifest = {format:'gonglun-live-1'; repositoryId:number; since:string; lastIssue:number; rooms:Record<string,number>};
type Room = {issue:number; tail:number};
type File = {path:string; content:string; type:'blob'; mode:'100644'};
const file = (path:string, content:string): File => ({path, content, type:'blob', mode:'100644'});
const limit = 4 * 1024 * 1024;

export async function archiveGitDiscussions(repo: string, repoId: number, branch: string, origin: string, githubToken: string, readToken?: string) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !positiveId(repoId) || !branch || !githubToken) throw new Error('Invalid repository configuration');
  const api = 'https://api.github.com/repos/' + repo, ref = 'heads/' + branch.split('/').map(encodeURIComponent).join('/');
  const live = serviceOrigin(origin) + '/api/git-live/' + repo;
  const http = (url:string, token:string|undefined, method='GET', body?:object) => fetch(url, {method, redirect:'error',
    headers:{Accept:'application/vnd.github+json', ...(token && {Authorization:'Bearer ' + token}), ...(body && {'Content-Type':'application/json'})},
    ...(body && {body:JSON.stringify(body)}), signal:AbortSignal.timeout(30_000)});
  async function data(response: Response) {
    if (!response.ok) throw new Error('Archive request failed (HTTP ' + response.status + ')');
    return response.json();
  }
  const git = async (path:string, body?:object) => data(await http(api + path, githubToken, body ? 'POST' : 'GET', body));
  const read = async (path:string) => data(await http(live + path, readToken));

  // Freeze this run's upper bounds. Newly arriving batches are picked up by the next run.
  const rooms:Room[] = [];
  let since = '', after = 0;
  for (;;) {
    const result = await read('/archive-index?after=' + after);
    if (result.repositoryId !== repoId || !Number.isFinite(Date.parse(result.since)) || (since && result.since !== since) ||
        !Array.isArray(result.rooms) || result.rooms.length > 200) throw new Error('Archive index belongs to a different repository');
    since = result.since;
    for (const room of result.rooms) {
      if (!positiveId(room.issue) || room.issue <= after || !Number.isSafeInteger(room.tail) || room.tail < 0) throw new Error('Invalid room cursor');
      rooms.push(room); after = room.issue;
    }
    if (result.rooms.length < 200) break;
  }
  if (!rooms.length) return;
  const deadline = Date.now() + 240_000;
  for (let conflicts = 0; Date.now() < deadline;) {
    const head = (await git('/git/ref/' + ref)).object.sha;
    const saved = await http(api + '/contents/' + manifestPath + '?ref=' + encodeURIComponent(head), githubToken);
    let state:Manifest = {format:'gonglun-live-1',repositoryId:repoId,since,lastIssue:0,rooms:{}};
    if (saved.status !== 404) {
      const previous = await data(saved);
      if (previous.type !== 'file' || previous.encoding !== 'base64') throw new Error('Unsupported archive index');
      state = JSON.parse(Buffer.from(previous.content,'base64').toString('utf8'));
      if (state.format !== 'gonglun-live-1' || state.repositoryId !== repoId || state.since !== since || !state.rooms ||
          Object.entries(state.rooms).some(([id,n]) => !/^[1-9]\d*$/.test(id) || !positiveId(n))) throw new Error('Existing archive index does not match the repository');
    }
    const files:File[] = [];
    let bytes = 0;
    const active = rooms.filter(room => room.tail > (state.rooms[room.issue] ?? 0));
    if (!active.length) return;
    // Round robin across Issues so a busy discussion cannot starve a quieter one.
    const start = active.findIndex(room => room.issue > state.lastIssue);
    const ordered = start > 0 ? [...active.slice(start), ...active.slice(0,start)] : active;
    for (const room of ordered) {
      const first = (state.rooms[room.issue] ?? 0) + 1;
      let cursor = first - 1;
      const lines:string[] = [];
      do {
        const rows = await read('/' + room.issue + '/archive?after=' + cursor) as (PaidBatch & {seq:number})[];
        if (!Array.isArray(rows) || !rows.length || rows.length > 100) throw new Error('Missing publication page');
        for (const row of rows) {
          if (row.seq !== cursor + 1 || !positiveId(row.actor) || !Array.isArray(row.delta?.entries) || !row.delta.entries.length)
            throw new Error('Invalid publication sequence');
          const line = JSON.stringify(row) + '\n';
          lines.push(line); bytes += Buffer.byteLength(line); cursor++;
          if (cursor >= room.tail || bytes >= limit) break;
        }
      } while (cursor < room.tail && bytes < limit && ordered.length === 1);
      files.push(file(root + '/' + room.issue + '/' + first + '-' + cursor + '.jsonl', lines.join('')));
      state.rooms[room.issue] = cursor;
      state.lastIssue = room.issue;
      if (bytes >= limit || files.length === 50) break;
    }
    files.push(file(manifestPath, JSON.stringify(state) + '\n'));
    const parent = await git('/git/commits/' + head);
    const tree = await git('/git/trees', {base_tree:parent.tree.sha, tree:files});
    const commit = await git('/git/commits', {tree:tree.sha, parents:[head], message:'批量归档公论讨论'});
    const update = await http(api + '/git/refs/' + ref, githubToken, 'PATCH', {sha:commit.sha, force:false});
    if (update.ok) { conflicts = 0; continue; }
    if (![409,422].includes(update.status) || ++conflicts >= 4) throw new Error('Cannot update the archive branch (HTTP ' + update.status + ')');
    await delay(200 * conflicts);
  }
}

export function runLiveArchive() {
  const env = process.env, repo = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH!, 'utf8')).repository;
  if (env.GITHUB_REF !== 'refs/heads/' + repo.default_branch) throw new Error('Use the default branch');
  return archiveGitDiscussions(env.GITHUB_REPOSITORY!, repo.id, repo.default_branch, env.GONGLUN_PUBLIC_ORIGIN!, env.GH_TOKEN!, env.GONGLUN_ARCHIVE_READ_TOKEN);
}