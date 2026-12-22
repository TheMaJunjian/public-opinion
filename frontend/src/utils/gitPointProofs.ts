import { translate } from '../i18n/messages';
import { meetingHash, type GitPointsPolicy, type PointCheckpoint, type PointEvidence } from '@gonglun/core';
import { pointProofKeyPrefix } from './gitSessionStorage';
export { pointProofKeyPrefix } from './gitSessionStorage';

export type PointProofHead = { checkpoint: PointCheckpoint; seal: string | null };
type Block = { start: number; previous: string | null; records: PointEvidence[] };
const blockSize = 128;
const digest = /^[a-f0-9]{64}$/;
export const pointProofScope = (repository: string, policy: GitPointsPolicy) => pointProofKeyPrefix +
  JSON.stringify([repository, policy.version, policy.repositoryId, policy.journal, policy.journalId, policy.activatedAt]);

export const sameCheckpoint = (a?: PointCheckpoint, b?: PointCheckpoint) =>
  a?.count === b?.count && a?.digest === b?.digest;
export const sameProofHead = (a?: PointProofHead, b?: PointProofHead) =>
  sameCheckpoint(a?.checkpoint, b?.checkpoint) && a?.seal === b?.seal;
const sealBlock = (scope: string, block: Block) =>
  meetingHash(JSON.stringify([scope, block.start, block.previous, block.records]));
const blockKey = (scope: string, seal: string) => scope + ':' + seal;
export class PointProofRace extends Error {
  constructor() { super(translate('其他标签页已更新贡献点凭据，请重新同步。')); }
}
export class InvalidPointProofHead extends Error {}

function validHead(head?: PointProofHead): PointProofHead | undefined {
  if (head?.checkpoint && Number.isSafeInteger(head.checkpoint.count) && head.checkpoint.count >= 0 &&
      typeof head.checkpoint.digest === 'string' && digest.test(head.checkpoint.digest) &&
      (head.checkpoint.count === 0 ? head.seal === null : typeof head.seal === 'string' && digest.test(head.seal))) return head;
}

export async function readPointProofHead(scope: string, signal: AbortSignal): Promise<PointProofHead | undefined> {
  const { withArchiveStore } = await import('./exportViewerCache');
  const head = await withArchiveStore('readonly', store => store.get(scope), signal);
  if (head !== undefined && !validHead(head)) throw new InvalidPointProofHead(translate('本机贡献点凭据的索引损坏。'));
  return head;
}

/** The compare-and-swap, original signed records and new head commit in one IDB transaction. */
export async function savePointProofs(scope: string, observed: PointProofHead | undefined, parent: PointProofHead | undefined,
  checkpoint: PointCheckpoint, records: readonly PointEvidence[], signal: AbortSignal): Promise<PointProofHead> {
  let start = parent?.checkpoint.count ?? 0, seal = parent?.seal ?? null;
  if (start > checkpoint.count || records.length !== checkpoint.count) throw new PointProofRace();
  if (parent && sameProofHead(observed, parent) && sameCheckpoint(checkpoint, parent.checkpoint)) return parent;
  const blocks: { block: Block; seal: string }[] = [];
  while (start < records.length) {
    signal.throwIfAborted();
    const block: Block = { start, previous: seal, records: records.slice(start, start + blockSize) };
    seal = await sealBlock(scope, block);
    blocks.push({ block, seal });
    start += block.records.length;
  }
  const next = { checkpoint, seal };
  const { withArchiveStore } = await import('./exportViewerCache');
  let raced = false;
  await withArchiveStore('readwrite', store => {
    const read = store.get(scope);
    read.onsuccess = () => {
      const current = validHead(read.result);
      if (!sameProofHead(current, observed)) {
        raced = !sameProofHead(current, next);
        return;
      }
      for (const { block, seal } of blocks) store.put(block, blockKey(scope, seal));
      store.put(next, scope);
    };
    return read;
  }, signal);
  if (raced) throw new PointProofRace();
  return next;
}

/** Read backwards in one consistent transaction. Trust only the seal saved before the incident. */
export async function readPointProofs(scope: string, head: PointProofHead, signal: AbortSignal): Promise<PointEvidence[] | undefined> {
  let end = head.checkpoint.count;
  const last = head.seal;
  if (!end) return last === null ? [] : undefined;
  if (!last || !digest.test(last)) return;
  const { withArchiveStore } = await import('./exportViewerCache');
  const blocks: { block: Block; seal: string }[] = [];
  await withArchiveStore('readonly', store => {
    function readPrevious(expected: string): IDBRequest {
      const read = store.get(blockKey(scope, expected));
      read.onsuccess = () => {
        const block: Block | undefined = read.result;
        if (!block || !Number.isSafeInteger(block.start) || block.start < 0 ||
            !Array.isArray(block.records) || !block.records.length || block.records.length > blockSize ||
            block.start + block.records.length !== end || (block.start ? !digest.test(block.previous ?? '') : block.previous !== null)) return;
        blocks.push({ block, seal: expected });
        end = block.start;
        if (block.previous) readPrevious(block.previous);
      };
      return read;
    }
    return readPrevious(last);
  }, signal);
  if (end) return;
  const records: PointEvidence[] = [];
  for (const { block, seal } of blocks.reverse()) {
    signal.throwIfAborted();
    if (await sealBlock(scope, block) !== seal) return;
    records.push(...block.records);
  }
  return records;
}
