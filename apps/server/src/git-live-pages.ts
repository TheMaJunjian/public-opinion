import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { DomainError } from './db.js';
import type { GitLiveStore } from './git-live-store.js';
import { displayBatch } from './git-live-stream.js';

const compress = promisify(gzip);
type Body = {buffer: Buffer; gzip: boolean};
type Page = {
  kind: 'loading' | 'full' | 'poll';
  until: number;
  bytes: number;
  result: Promise<Body>;
  compressed?: Promise<Body>;
};

/** Every request is authorized before this cache. Only display data can be
 * shared, scoped by the verified numeric repository and Issue. Archive clients
 * read the original JSON including receipts directly from the database. */
export class GitDisplayPages {
  private pages = new Map<string, Page>();
  private bytes = 0;
  private compressing = 0;

  constructor(private ledger: Pick<GitLiveStore, 'messages' | 'tail'>) {}

  private async load(repo: number, issue: number, after: number) {
    const rows = await this.ledger.messages(repo, issue, after);
    if (!rows.length && after > 0 && after > await this.ledger.tail(repo, issue)) {
      throw new DomainError('本机的讨论进度超过了服务器，请联系管理员核对归档。', 409, 'GIT_HISTORY_BEHIND');
    }
    return {full: rows.length === 100, buffer: Buffer.from(JSON.stringify(rows.map(displayBatch)))};
  }

  private remove(key: string) {
    const item = this.pages.get(key);
    if (item) this.bytes -= item.bytes;
    this.pages.delete(key);
  }

  private count(page: Page, size: number) {
    page.bytes += size;
    this.bytes += size;
    while (this.bytes > 8 * 1024 * 1024) this.remove(this.pages.keys().next().value!);
  }

  invalidate(repo: number, issue: number) {
    const prefix = repo + '/' + issue + '/';
    // An append cannot change a complete page in the verified prefix.
    for (const [key, page] of this.pages) {
      if (page.kind !== 'full' && key.startsWith(prefix)) this.remove(key);
    }
  }

  private read(key: string, repo: number, issue: number, after: number, poll: boolean) {
    const now = Date.now(), old = this.pages.get(key);
    // Share concurrent reads and immutable history. A manual refresh must
    // bypass an earlier poll's cached tail, including an empty page.
    if (old && old.until > now && (poll || old.kind !== 'poll')) return old;
    if (old) this.remove(key);
    const result = this.load(repo, issue, after).then(({buffer, full}) => {
      if (this.pages.get(key) === page) {
        if ((!full && !poll) || buffer.byteLength > 256 * 1024) this.remove(key);
        else {
          page.kind = full ? 'full' : 'poll';
          if (full) page.until = Date.now() + 15_000;
          this.count(page, buffer.byteLength);
        }
      }
      return {buffer, gzip: false};
    }, error => {
      if (this.pages.get(key) === page) this.remove(key);
      throw error;
    });
    const page: Page = {kind: 'loading', until: now + 1000, bytes: 0, result};
    this.pages.set(key, page);
    if (this.pages.size > 1024) this.remove(this.pages.keys().next().value!);
    return page;
  }

  async get(repo: number, issue: number, after: number, poll: boolean, allowGzip = false) {
    const key = repo + '/' + issue + '/' + after;
    const page = this.read(key, repo, issue, after, poll);
    const raw = await page.result;
    if (!allowGzip || raw.buffer.byteLength < 512 || this.pages.get(key) !== page) return raw;
    // Compress only reusable pages. The proxy can handle uncached responses.
    if (page.compressed) return page.compressed;
    if (this.compressing >= 8) return raw;
    this.compressing++;
    page.compressed = compress(raw.buffer, {level: 4}).then(bytes => {
      if (bytes.length >= raw.buffer.length) return raw;
      // zlib can return a tiny slice of a much larger allocation.
      const buffer = Buffer.from(bytes);
      if (this.pages.get(key) === page) this.count(page, buffer.byteLength);
      return {buffer, gzip: true};
    }, () => raw).finally(() => { this.compressing--; });
    return page.compressed;
  }
}
