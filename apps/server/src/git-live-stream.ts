import type { Response } from 'express';
import type { GitLiveStore, LiveBatch, RoomCursor } from './git-live-store.js';

type PublicLease = {expires: number; retry: number; readers: number; renew: () => Promise<number>};
type Viewer = {response: Response; expires: number; lease?: PublicLease; after: number; compact: boolean; heartbeat: number; remove: () => void};
type Channel = {repo: number; issue: number; after?: number; viewers: Set<Viewer>; busy: boolean; again: boolean; publicLease?: PublicLease};
type Notifications = Pick<GitLiveStore, 'listen' | 'changedRooms'>;

/** Only opted-in display clients omit device receipts. Archiving and verification use the full batch. */
export function displayBatch(batch: LiveBatch): LiveBatch {
  return {...batch, delta: {...batch.delta, receipts: undefined}};
}

export class GitRoomStreams {
  private rooms = new Map<string, Channel>();
  private timer?: ReturnType<typeof setInterval>;
  private listener?: ReturnType<Notifications['listen']>;
  private stopping?: Promise<void>;
  private nextCheck = 0;
  private checking = false;
  private closed = false;
  private viewers = 0;

  constructor(
    private read: (repo: number, issue: number, after: number) => Promise<LiveBatch[]>,
    private tail: (repo: number, issue: number) => Promise<number>,
    private notifications?: Notifications,
    private capacity = Infinity,
  ) {}

  private drop(viewer: Viewer) {
    viewer.remove();
    if (!viewer.response.destroyed) viewer.response.destroy();
  }
  private send(viewer: Viewer, frame: string | Buffer) {
    const res = viewer.response;
    // Backpressure, expiry and missed close events must all release the room immediately.
    if (res.destroyed || res.closed || res.writableEnded || res.writableLength > 512*1024 || (viewer.lease?.expires ?? viewer.expires) <= Date.now()) {
      this.drop(viewer);
      return;
    }
    try { res.write(frame); } catch { this.drop(viewer); }
  }
  private welcome(viewer: Viewer, tail: number) {
    this.send(viewer, viewer.after === tail ? ': connected\n\n' : 'event: catchup\ndata: {}\n\n');
  }
  subscribe(repo: number, issue: number, after: number, expires: number, res: Response, compact = false, renew?: () => Promise<number>) {
    // Access checks can take longer than the lifetime of the HTTP request.
    if (res.destroyed || res.closed || res.writableEnded) return;
    if (this.closed || expires <= Date.now()) { res.status(503).end(); return; }
    if (this.viewers >= this.capacity) {
      res.set({'Retry-After':'180','X-Gonglun-Stream-Mode':'poll'});
      res.status(429).end();
      return;
    }
    const key = repo + '/' + issue;
    const existing = this.rooms.get(key);
    const room:Channel = existing ?? {repo, issue, viewers:new Set(), busy:false, again:false};
    const remove = () => {
      if (!room.viewers.delete(viewer)) return;
      this.viewers--;
      res.off('close', remove);
      if (viewer.lease && --viewer.lease.readers === 0 && room.publicLease === viewer.lease) room.publicLease = undefined;
      if (!room.viewers.size && this.rooms.get(key) === room) this.rooms.delete(key);
      if (!this.rooms.size) this.stopWatching();
    };
    const viewer: Viewer = {response:res, expires, after, compact, remove, heartbeat:Date.now() + Math.random()*20_000};
    if (renew) {
      if (!room.publicLease || room.publicLease.expires <= Date.now()) room.publicLease = {expires,retry:0,readers:0,renew};
      viewer.lease = room.publicLease;
      viewer.lease.readers++;
    }
    this.rooms.set(key, room);
    room.viewers.add(viewer);
    this.viewers++;
    res.once('close', remove);
    try {
      res.set({'Content-Type':'text/event-stream', 'Cache-Control':'no-store, no-transform', 'X-Accel-Buffering':'no'});
      res.flushHeaders();
    } catch { this.drop(viewer); return; }
    if (!room.viewers.size) return;
    if (!this.timer) this.watch();
    if (room.after !== undefined) this.welcome(viewer, room.after);
    if (!existing) {
      // A stale or invalid viewer cursor only affects that viewer's catch-up.
      void this.tail(repo, issue).then(tail => {
        if (!room.viewers.size) return;
        room.after = tail;
        for (const peer of room.viewers) this.welcome(peer, tail);
        // Closes the race between obtaining the shared tail and starting LISTEN.
        void this.flush(room);
      }).catch(() => { for (const peer of room.viewers) this.drop(peer); });
    }
  }

  private watch() {
    this.listener = this.notifications?.listen(
      ({repo,issue,tail}) => this.wake(repo,issue,tail),
      () => { this.nextCheck = 0; void this.check(); },
    );
    this.timer = setInterval(() => {
      const now = Date.now();
      for (const room of this.rooms.values()) {
        const lease = room.publicLease;
        // Public streams share one anonymous visibility check. Do not tear down thousands of
        // identical sockets every time the public metadata cache expires.
        if (lease && lease.expires > now && lease.expires - now < 25_000 && lease.retry <= now) {
          lease.retry = Infinity;
          void lease.renew().then(expires => { lease.expires = expires; lease.retry = Date.now()+5000; })
            .catch(() => { lease.retry = Date.now()+5000; });
        }
        for (const peer of room.viewers) {
          if ((peer.lease?.expires ?? peer.expires) <= now || peer.response.destroyed || peer.response.closed || peer.response.writableEnded) this.drop(peer);
          else if (peer.heartbeat <= now) {
            peer.heartbeat = now + 20_000;
            this.send(peer, ': keepalive\n\n');
          }
        }
      }
      if (now >= this.nextCheck || !this.listener?.connected()) void this.check();
    }, 2000).unref();
  }

  private stopWatching() {
    clearInterval(this.timer);
    this.timer = undefined;
    if (this.listener) {
      const done = this.listener.close();
      this.listener = undefined;
      this.stopping = done;
      void done.finally(() => { if (this.stopping === done) this.stopping = undefined; });
    }
  }

  private async check() {
    if (this.checking || !this.notifications || !this.rooms.size) return;
    this.checking = true;
    this.nextCheck = Date.now() + 30_000;
    const cursors: RoomCursor[] = [];
    const observed = new Map<string, {room: Channel; after: number}>();
    for (const [key, room] of this.rooms) {
      const {repo, issue, after} = room;
      if (after === undefined) continue;
      cursors.push({repo, issue, after});
      observed.set(key, {room, after});
    }
    try {
      if (cursors.length) for (const {repo, issue, tail} of await this.notifications.changedRooms(cursors)) {
        // Compare against the cursor from the start of this specific query.
        // A normal notification can arrive while the query is running.
        const key = repo+'/'+issue, prior = observed.get(key);
        if (!prior || prior.room !== this.rooms.get(key)) continue;
        const room = prior.room;
        if (tail < prior.after && room.after === prior.after) {
          for (const viewer of room.viewers) this.drop(viewer);
        } else this.wake(repo, issue, tail);
      }
    } catch {
      // A missed notification or transient read failure can be repaired without evicting every reader.
      this.nextCheck = 0;
    } finally { this.checking = false; }
  }

  wake(repo: number, issue: number, tail?: number) {
    const room = this.rooms.get(repo + '/' + issue);
    if (room && (tail === undefined || room.after === undefined || tail > room.after)) void this.flush(room);
  }
  localWrite(repo: number, issue: number) {
    if (!this.listener?.connected()) this.wake(repo,issue);
  }

  private broadcast(room: Channel, records: LiveBatch[]) {
    const formats = new Set<boolean>();
    for (const peer of room.viewers) {
      formats.add(peer.compact);
      if (formats.size === 2) break;
    }
    for (const compact of formats) {
      let rows:string[] = [], bytes = 0;
      const send = () => {
        const frame = Buffer.from('event: batches\ndata: [' + rows.join(',') + ']\n\n');
        for (const viewer of room.viewers) if (viewer.compact === compact) this.send(viewer, frame);
        rows = [];
        bytes = 0;
      };
      for (const record of records) {
        const row = JSON.stringify(compact ? displayBatch(record) : record), size = Buffer.byteLength(row);
        if (rows.length && bytes + size > 128*1024) send();
        rows.push(row);
        bytes += size + 1;
      }
      if (rows.length) send();
    }
  }
  private async flush(room: Channel) {
    if (room.after === undefined || !room.viewers.size) return;
    if (room.busy) { room.again = true; return; }
    room.busy = true;
    try {
      do {
        room.again = false;
        const records = await this.read(room.repo, room.issue, room.after);
        if (records.length) {
          this.broadcast(room, records);
          room.after = records[records.length-1].seq;
        }
        room.again ||= records.length === 100;
      } while (room.again && room.viewers.size);
    } catch {
      for (const viewer of room.viewers) this.drop(viewer);
    } finally { room.busy = false; }
  }
  async close() {
    this.closed = true;
    this.stopWatching();
    for (const room of this.rooms.values()) for (const viewer of room.viewers) {
      viewer.remove();
      viewer.response.end();
    }
    this.rooms.clear();
    await this.stopping;
  }
}
