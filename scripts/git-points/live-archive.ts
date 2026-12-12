import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { positiveId } from '../../packages/core/src/git-points.js';
import { serviceOrigin } from '../../packages/core/src/git-live.js';
import { archiveFiles, archiveSegmentPath, checkArchiveRow, extendDigest, firstDigest, parseLiveManifest, validProof, verifySegments,
  type ArchiveRow, type ArchiveProof, type LiveManifest } from '../../packages/core/src/git-archive.js';

const root = 'gonglun/live', manifestPath = root + '/index.json';
type Room = {issue:number; tail:number; proof:ArchiveProof};
type File = {path:string; content:string; type:'blob'; mode:'100644'};
type TreeEntry = {path:string; sha:string; type:string; mode?:string};
const file = (path:string, content:string): File => ({path, content, type:'blob', mode:'100644'});
const limit = 4 * 1024 * 1024;
const fileTarget = 1_000_000;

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
  const blob = async (sha:string) => {
    const item = await git('/git/blobs/' + encodeURIComponent(sha));
    if (item.encoding !== 'base64' || typeof item.content !== 'string') throw new Error('Invalid Git archive blob');
    return Buffer.from(item.content,'base64').toString('utf8');
  };

  async function snapshot() {
    const rooms = new Map<number,Room>();
    let since = '', after = 0;
    for (;;) {
      const result = await read('/archive-index?after=' + after + '&proofs=1');
      if (result.repositoryId !== repoId || !Number.isFinite(Date.parse(result.since)) || (since && result.since !== since) ||
          !Array.isArray(result.rooms) || result.rooms.length > 200) throw new Error('Archive index belongs to a different repository');
      since = result.since;
      for (const room of result.rooms) {
        if (!positiveId(room.issue) || room.issue <= after || !Number.isSafeInteger(room.tail) || room.tail < 0) throw new Error('Invalid room cursor');
        if (room.tail && (!validProof(room.proof) || room.proof.tail !== room.tail)) throw new Error('Missing archive proof. Upgrade the service first.');
        rooms.set(room.issue,room); after = room.issue;
      }
      if (result.rooms.length < 200) return {rooms,since};
    }
  }

  async function checkpoint(room:Room, at:number):Promise<ArchiveProof> {
    if (at === room.tail) return room.proof;
    const proof = await read('/' + room.issue + '/archive-proof?at=' + at);
    if (!validProof(proof) || proof.tail !== at) throw new Error('Invalid publication checkpoint');
    return proof;
  }

  async function conflict(issue:number, prior?:ArchiveProof):Promise<never> {
    let outcome = 'Check the database backup before resuming writes.';
    if (prior) {
      // The service authenticates this old checkpoint before it may pause any repository.
      const response = await http(live + '/' + issue + '/archive-conflict',readToken,'POST',prior);
      if (response.ok && (await response.json()).paused) outcome = 'The service has paused writes. Restore and verify the database.';
    }
    throw new Error('Git archive and service history diverged at Issue ' + issue + '. ' + outcome);
  }

  async function treeEntries(sha:string): Promise<TreeEntry[]> {
    const tree = await git('/git/trees/' + encodeURIComponent(sha));
    if (tree.truncated || !Array.isArray(tree.tree)) throw new Error('Incomplete archive directory');
    return tree.tree;
  }

  async function priorState(head:string,since:string):Promise<LiveManifest> {
    const saved = await http(api + '/contents/' + manifestPath + '?ref=' + encodeURIComponent(head), githubToken);
    if (saved.status === 404) {
      const dir = await http(api + '/contents/' + root + '?ref=' + encodeURIComponent(head), githubToken);
      if (dir.status !== 404) throw new Error('Archive directory exists without an index. Restore index.json first.');
      return {format:'gonglun-live-1',repositoryId:repoId,since,lastIssue:0,rooms:{}};
    }
    const item = await data(saved);
    if (item.type !== 'file') throw new Error('Unsupported archive index');
    const state = parseLiveManifest(item.encoding === 'base64' ? Buffer.from(item.content,'base64').toString('utf8') : await blob(item.sha));
    if (state.repositoryId !== repoId || state.since !== since) throw new Error('Existing archive index does not match the repository');
    return state;
  }

  // Read the Git head before freezing the database snapshot. After a competing update
  // we must refetch both, otherwise a newer commit could look like a database rollback.
  const deadline = Date.now() + 240_000;
  for (let conflicts = 0; Date.now() < deadline;) {
    let head = (await git('/git/ref/' + ref)).object.sha as string;
    const {rooms,since} = await snapshot();
    const state = await priorState(head,since);
    let updated = state.proofs === undefined;
    const proofs = state.proofs ??= {};
    let legacyDirectories: TreeEntry[] | undefined;
    for (const [id,tail] of Object.entries(state.rooms)) {
      const issue = Number(id), room = rooms.get(issue), prior = proofs[id];
      if (!room || room.tail < tail) return conflict(issue,prior);
      const verified = await checkpoint(room,tail);
      if (!prior || prior.tail !== tail) {
        // First upgrade from the old numeric cursor. Check all files at that immutable
        // commit, including if the restored DB has already reused the old sequence.
        if (!legacyDirectories) {
          let tree = (await git('/git/commits/' + head)).tree.sha;
          for (const path of root.split('/')) {
            tree = (await treeEntries(tree)).find(entry => entry.type === 'tree' && entry.path === path)?.sha;
            if (!tree) throw new Error('Missing Git archive directory');
          }
          legacyDirectories = await treeEntries(tree);
        }
        const directory = legacyDirectories.find(entry => entry.type === 'tree' && entry.path === id);
        if (!directory) throw new Error('Missing Git archive for Issue ' + id);
        const files = await archiveFiles(directory.sha,async sha=>(await treeEntries(sha)).map(entry=>({
          name:entry.path,ref:entry.sha,kind:entry.type==='tree'?'directory':entry.type==='blob'&&entry.mode!=='120000'?'file':'other',
        })));
        const digest = await verifySegments([...files.keys()],tail,path => blob(files.get(path)!));
        if (digest !== verified.digest) return conflict(issue,prior);
      } else if (prior.digest !== verified.digest) return conflict(issue,prior);
      if (prior?.seal !== verified.seal) { proofs[id] = verified; updated = true; }
    }
    let baseTree: string | undefined;
    while (Date.now() < deadline) {
      const files:File[] = [];
      let bytes = 0;
      const active = [...rooms.values()].filter(room => room.tail > (state.rooms[room.issue] ?? 0));
      if (!active.length && !updated) return;
      // Round robin across Issues so a busy discussion cannot starve a quieter one.
      const start = active.findIndex(room => room.issue > state.lastIssue);
      const ordered = start > 0 ? [...active.slice(start), ...active.slice(0,start)] : active;
      for (const room of ordered) {
        let cursor = state.rooms[room.issue] ?? 0;
        let digest: Uint8Array = cursor ? Buffer.from(proofs[room.issue].digest,'hex') : firstDigest();
        const lines:string[] = [];
        let partBytes=0;
        const finishFile=()=>{
          const path=archiveSegmentPath(cursor-lines.length+1,cursor);
          files.push(file(root+'/'+room.issue+'/'+path,lines.join('')));
          lines.length=0;
          partBytes=0;
        };
        do {
          const rows = await read('/' + room.issue + '/archive?after=' + cursor) as ArchiveRow[];
          if (!Array.isArray(rows) || !rows.length || rows.length > 100) throw new Error('Missing publication page');
          for (const row of rows) {
            checkArchiveRow(row,cursor+1);
            const line = JSON.stringify(row) + '\n';
            const size=Buffer.byteLength(line);
            if (lines.length && partBytes+size>fileTarget) {
              finishFile();
              if (files.length===50) break;
            }
            lines.push(line); partBytes+=size; bytes+=size; cursor++;
            digest = extendDigest(digest,row);
            if (cursor >= room.tail || bytes >= limit) break;
          }
        } while (cursor < room.tail && bytes < limit && ordered.length === 1 && files.length<50);
        const proof = await checkpoint(room,cursor);
        if (proof.digest !== Buffer.from(digest).toString('hex')) throw new Error('Publication payload failed verification for Issue ' + room.issue);
        if (lines.length) finishFile();
        state.rooms[room.issue] = cursor;
        proofs[room.issue] = proof;
        state.lastIssue = room.issue;
        if (bytes >= limit || files.length === 50) break;
      }
      files.push(file(manifestPath, JSON.stringify(state) + '\n'));
      baseTree ??= (await git('/git/commits/' + head)).tree.sha;
      const tree = await git('/git/trees', {base_tree:baseTree, tree:files});
      const commit = await git('/git/commits', {tree:tree.sha, parents:[head], message:'批量归档公论讨论'});
      const update = await http(api + '/git/refs/' + ref, githubToken, 'PATCH', {sha:commit.sha, force:false});
      if (update.ok) {
        head = commit.sha; baseTree = tree.sha; conflicts = 0; updated = false;
        if (!active.some(room=>room.tail > (state.rooms[room.issue] ?? 0))) return;
        continue;
      }
      if (![409,422].includes(update.status) || ++conflicts >= 4) throw new Error('Cannot update the archive branch (HTTP ' + update.status + ')');
      await delay(200 * conflicts);
      break;
    }
  }
  throw new Error('Archive time budget exceeded. Rerun to continue from the last verified commit.');
}

export function runLiveArchive() {
  const env = process.env, repo = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH!, 'utf8')).repository;
  if (env.GITHUB_REF !== 'refs/heads/' + repo.default_branch) throw new Error('Use the default branch');
  return archiveGitDiscussions(env.GITHUB_REPOSITORY!, repo.id, repo.default_branch, env.GONGLUN_PUBLIC_ORIGIN!, env.GH_TOKEN!, env.GONGLUN_ARCHIVE_READ_TOKEN);
}
