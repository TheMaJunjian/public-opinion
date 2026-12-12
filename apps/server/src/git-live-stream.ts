import type { Response } from 'express';
import type { LiveBatch } from './git-live-store.js';

type Viewer = {response: Response; expires: number; after: number};
type Channel = {repo: number; issue: number; after?: number; viewers: Set<Viewer>; busy: boolean; again: boolean};

export class GitRoomStreams {
  private rooms = new Map<string, Channel>();
  private timer?: ReturnType<typeof setInterval>;
  private heartbeat = 0;
  private closed = false;
  constructor(
    private read: (repo: number, issue: number, after: number) => Promise<LiveBatch[]>,
    private tail: (repo: number, issue: number) => Promise<number>
  ) {}
  private send(viewer: Viewer, frame: string | Buffer) {
    const res = viewer.response;
    // Let slow readers reconnect from their durable cursors before a socket builds up a large queue.
    if (res.destroyed || res.writableEnded || res.writableLength > 512*1024 || viewer.expires <= Date.now()) {
      res.destroy();
      return;
    }
    res.write(frame);
  }
  private welcome(viewer: Viewer, tail: number) {
    this.send(viewer, viewer.after === tail ? ': connected\n\n' : 'event: catchup\ndata: {}\n\n');
  }
  subscribe(repo: number, issue: number, after: number, expires: number, res: Response) {
    if (this.closed) { res.status(503).end(); return; }
    const key = repo + '/' + issue;
    const existing = this.rooms.get(key);
    const room:Channel = existing ?? {repo, issue, viewers:new Set(), busy:false, again:false};
    const viewer = {response:res, expires, after};
    this.rooms.set(key, room);
    res.set({'Content-Type':'text/event-stream', 'Cache-Control':'no-store', 'X-Accel-Buffering':'no'});
    res.flushHeaders();
    room.viewers.add(viewer);
    res.on('close', () => {
      room.viewers.delete(viewer);
      if (!room.viewers.size && this.rooms.get(key) === room) this.rooms.delete(key);
      if (!this.rooms.size) { clearInterval(this.timer); this.timer = undefined; }
    });
    if (room.after !== undefined) this.welcome(viewer, room.after);
    if (!existing) {
      // The database supplies the shared tail. An old or invalid client cursor only affects that client's catch-up.
      void this.tail(repo, issue).then(tail => {
        if (!room.viewers.size) return;
        room.after = tail;
        for (const peer of room.viewers) this.welcome(peer, tail);
        void this.flush(room);
      }).catch(() => { for (const peer of room.viewers) peer.response.destroy(); });
    }
    if (!this.timer) this.timer = setInterval(() => {
      const beat = Date.now() - this.heartbeat >= 20_000;
      if (beat) this.heartbeat = Date.now();
      for (const active of this.rooms.values()) {
        if (beat) for (const peer of active.viewers) this.send(peer, ': keepalive\n\n');
        void this.flush(active);
      }
    }, 2000).unref();
  }
  wake(repo: number, issue: number) {
    const room = this.rooms.get(repo + '/' + issue);
    if (room) void this.flush(room);
  }
  private broadcast(room: Channel, records: LiveBatch[]) {
    let rows:string[] = [], bytes = 0;
    const send = () => {
      const frame = Buffer.from('event: batches\ndata: [' + rows.join(',') + ']\n\n');
      for (const viewer of room.viewers) this.send(viewer, frame);
      rows = [];
      bytes = 0;
    };
    for (const record of records) {
      const row = JSON.stringify(record), size = Buffer.byteLength(row);
      if (rows.length && bytes + size > 128*1024) send();
      rows.push(row);
      bytes += size + 1;
    }
    if (rows.length) send();
  }
  private async flush(room: Channel) {
    if (room.after === undefined) return;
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
      for (const viewer of room.viewers) viewer.response.destroy();
    } finally { room.busy = false; }
  }
  close() {
    this.closed = true;
    clearInterval(this.timer);
    for (const room of this.rooms.values()) for (const viewer of room.viewers) viewer.response.end();
    this.rooms.clear();
  }
}
