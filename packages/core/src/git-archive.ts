// Node-only helpers shared by the server, migration, offline verifier and Actions worker.
import { createHash } from 'node:crypto';
import { positiveId, type PaidBatch } from './git-points.js';

export type ArchiveRow = PaidBatch & {seq:number};
export type ArchiveProof = {tail:number; digest:string; seal:string};
export type LiveManifest = {
  format:'gonglun-live-1'; repositoryId:number; since:string; lastIssue:number;
  rooms:Record<string,number>; proofs?:Record<string,ArchiveProof>;
};
export const firstDigest = () => Buffer.alloc(32);

// Preserve the order of signed nested fields. The seq is implicit in the length of the chain.
export function batchDigest(batch: PaidBatch) {
  return createHash('sha256').update(JSON.stringify([batch.actor,batch.login,batch.comment,batch.delta])).digest();
}
export function extendDigest(previous: Uint8Array, batch: PaidBatch) {
  return createHash('sha256').update(previous).update(batchDigest(batch)).digest();
}

export function validProof(proof: ArchiveProof | undefined): proof is ArchiveProof {
  return !!proof && positiveId(proof.tail) && typeof proof.digest === 'string' && typeof proof.seal === 'string'
    && /^[0-9a-f]{64}$/.test(proof.digest) && /^[0-9a-f]{64}$/.test(proof.seal);
}

export function parseLiveManifest(text: string): LiveManifest {
  const state = JSON.parse(text) as LiveManifest;
  if (state?.format !== 'gonglun-live-1' || !positiveId(state.repositoryId) || typeof state.since !== 'string'
    || !Number.isFinite(Date.parse(state.since)) || !Number.isSafeInteger(state.lastIssue) || state.lastIssue < 0
    || !state.rooms || typeof state.rooms !== 'object' || Array.isArray(state.rooms)
    || Object.entries(state.rooms).some(([id,n]) => !/^[1-9]\d*$/.test(id) || !positiveId(Number(id)) || !positiveId(n))
    || state.proofs !== undefined && (!state.proofs || typeof state.proofs !== 'object' || Array.isArray(state.proofs)
      || Object.entries(state.proofs).some(([id,p]) => !Object.hasOwn(state.rooms,id) || !validProof(p) || p.tail > state.rooms[id]))) {
    throw new Error('Invalid Git archive manifest');
  }
  return state;
}

export function checkArchiveRow(row: ArchiveRow, seq: number) {
  if (row?.seq !== seq || !positiveId(row.actor) || !Array.isArray(row.delta?.entries) || !row.delta.entries.length)
    throw new Error('Invalid publication sequence at ' + seq);
}

/** A segment is filed by its starting sequence. Keep short discussions flat,
 * then limit each leaf to at most 1,000 distinct starting positions. */
export function archiveSegmentPath(start:number, end:number) {
  const name = start+'-'+end+'.jsonl';
  const bucket = Math.floor((start-1)/1000);
  return bucket ? 'parts-'+Math.floor(bucket/1000)+'/'+(bucket%1000)+'/'+name : name;
}

/** Walk only the two supported levels, using either Git tree IDs or local paths.
 * A link to another directory must never serve as an archive subtree. */
export async function archiveFiles(root:string, list:(directory:string)=>Promise<{
  name:string; ref:string; kind:'file'|'directory'|'other';
}[]>) {
  const files = new Map<string,string>();
  async function walk(directory:string, prefix:string, depth:number) {
    for (const {name,ref,kind} of await list(directory)) {
      if (name.endsWith('.jsonl')) {
        if (kind!=='file' || files.has(prefix+name)) throw new Error('Invalid archive segment file');
        files.set(prefix+name,ref);
      } else if ((depth===0 && /^parts-(?:0|[1-9]\d*)$/.test(name)) ||
          (depth===1 && /^(?:0|[1-9]\d{0,2})$/.test(name))) {
        if (kind!=='directory') throw new Error('Invalid archive subdirectory');
        await walk(ref,prefix+name+'/',depth+1);
      } else if (depth>0 && kind!=='file') throw new Error('Unexpected archive subdirectory');
    }
  }
  await walk(root,'',0);
  return files;
}

/** Used once for unsigned legacy indexes and independently during offline recovery. */
export async function verifySegments(paths: string[], tail: number, read: (path:string) => Promise<string>) {
  const segments = paths.filter(name => name.endsWith('.jsonl')).map(name => {
    const base = name.slice(name.lastIndexOf('/')+1);
    const match = /^([1-9]\d*)-([1-9]\d*)\.jsonl$/.exec(base);
    if (!match) throw new Error('Invalid archive segment name');
    const start = Number(match[1]), end = Number(match[2]);
    // Earlier releases wrote all segments directly in the Issue directory.
    if (name!==base && name!==archiveSegmentPath(start,end)) throw new Error('Invalid archive segment location');
    return {name,start,end};
  }).sort((a,b) => a.start - b.start);
  let cursor = 0, digest: Uint8Array = firstDigest();
  for (const {name,start,end} of segments) {
    if (start !== cursor + 1 || end < start || end > tail) throw new Error('Missing or overlapping Git archive segments');
    const lines = (await read(name)).trimEnd().split('\n');
    if (lines.length !== end - start + 1) throw new Error('Incomplete Git archive segment');
    for (const line of lines) {
      const row = JSON.parse(line) as ArchiveRow;
      checkArchiveRow(row,++cursor);
      digest = extendDigest(digest,row);
    }
  }
  if (cursor !== tail) throw new Error('Incomplete Git archive');
  return Buffer.from(digest).toString('hex');
}
