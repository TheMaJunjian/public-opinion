import { translate } from '../i18n/messages';
import { emptyPointsAccount, gitUsageReportMs, publicationId, type GitServiceBinding, type MeetingDelta, type PaidBatch, type PointReceipt, type PointsAccount, type UsageAction } from '@gonglun/core';
import type { GitMeetingCommentSource } from './gitMeetingComments';

type Publication = PaidBatch & {seq: number};
export type LiveWallet = {member: boolean; account?: PointsAccount & {duration:number}};
export type GitLiveConnection = 'connecting' | 'connected' | 'reconnecting' | 'polling';
export class GitHistoryBehind extends Error {}
class GitGatewayUnavailable extends Error {}
function retryable(error: unknown) {
  return error instanceof TypeError || error instanceof GitGatewayUnavailable ||
    error instanceof Error && error.name==='TimeoutError';
}
export const gitCatchUpDelay = () => 15_000 + Math.random()*10_000;
// The server normally sends a heartbeat every 20 seconds on an idle stream.
const streamTimeout = 60_000;
const hiddenGrace = 15_000;

function waitForReconnect(ms:number, signal:AbortSignal) {
  return new Promise<void>(resolve => {
    const done = () => { clearTimeout(timer); signal.removeEventListener('abort',done); resolve(); };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort',done,{once:true});
    if (signal.aborted) done();
  });
}
export class GitLiveClient {
  private readonly url: string;
  private records = new Map<number, Publication>();
  private connected = false;
  private polling = false;
  private tail = -1;
  private wallet?: {value: LiveWallet; at: number};
  private walletVersion = 0;

  constructor(source: GitMeetingCommentSource, readonly binding: GitServiceBinding, private token: string) {
    const api = new URL((import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '') + '/', location.href);
    // Only the service explicitly configured by this frontend may receive its credential.
    if (api.origin !== binding.origin) throw new Error(translate('请在仓库登记的公论站点 ') + binding.origin + translate(' 打开讨论。'));
    this.url = api.href + 'git-live' + new URL(source.repository).pathname + '/' + source.issue;
  }
  private headers(json = false) {
    return {...(this.token && {Authorization:'Bearer ' + this.token}), ...(json && {'Content-Type':'application/json'})};
  }
  private async request<T>(path: string, signal: AbortSignal, body?: unknown, keepalive = false): Promise<T> {
    const response = await fetch(this.url + path, {
      headers:this.headers(body !== undefined), redirect:'error', credentials:'omit', cache:'no-store',
      signal:AbortSignal.any([signal, AbortSignal.timeout(30_000)]), method:body === undefined ? 'GET' : 'POST',
      ...(body !== undefined && {body:JSON.stringify(body), keepalive}),
    });
    const result = await response.json().catch(() => undefined);
    if (response.status===409 && result?.code==='GIT_HISTORY_BEHIND') throw new GitHistoryBehind(result.error);
    if ([502,503,504].includes(response.status) && !result?.code)
      throw new GitGatewayUnavailable(result?.error || translate('公论服务暂时无法连接。'));
    if (!response.ok || result === undefined) throw new Error(result?.error || translate('无法连接仓库登记的公论服务。'));
    return result as T;
  }
  async balance(signal: AbortSignal, force = false) {
    if (!force && this.wallet && Date.now() - this.wallet.at < gitUsageReportMs) return this.wallet.value;
    const version = ++this.walletVersion;
    const value = await this.request<LiveWallet>('/wallet', signal);
    if (version === this.walletVersion) this.wallet = {value, at:Date.now()};
    return value;
  }
  refreshWallet() { this.walletVersion++; this.wallet = undefined; }
  async report(session: string, action: UsageAction, signal: AbortSignal) {
    const version = this.walletVersion;
    const send=()=>this.request<{available:number; duration:number; count?:number}>('/usage', signal, {session,action}, action === 'stop');
    const result = await send().catch(async error=>{
      signal.throwIfAborted();
      if (action==='stop' || !retryable(error)) throw error;
      // A missed five-minute tick can otherwise outlive the session lease. The
      // server merges overlapping periods for this same session and never double pays.
      await waitForReconnect(500+Math.random()*1500,signal);
      signal.throwIfAborted();
      return send();
    });
    if (version === this.walletVersion) {
      this.refreshWallet();
      // New servers include the ledger count, so ticking need not cause a second HTTP request.
      if (result.count !== undefined) this.wallet = {value:{member:true,
        account:{...emptyPointsAccount(), ...result, count:result.count}}, at:Date.now()};
    }
    return result;
  }
  async publish(delta: MeetingDelta, fee: number, signal: AbortSignal) {
    const send = () => this.request<PointReceipt>('/messages', signal, {delta,fee});
    try { return await send(); }
    catch (error) {
      signal.throwIfAborted();
      if (!retryable(error)) throw error;
      await waitForReconnect(300 + Math.random()*700, signal);
      signal.throwIfAborted();
      // The first transaction may have committed before the connection closed.
      const receipt = await this.receipt(publicationId(delta), signal);
      return receipt ?? await send();
    }
    finally { this.refreshWallet(); }
  }
  receipt(id: string, signal: AbortSignal) { return this.request<PointReceipt|null>('/receipt?id=' + encodeURIComponent(id), signal); }
  history(page: number, signal: AbortSignal) { return this.request<PointReceipt[]>('/history?page=' + page, signal); }
  resume(after: number) { this.tail = Math.max(this.tail, after); }
  committed(after: number) {
    for (const seq of this.records.keys()) if (seq <= after) this.records.delete(seq);
  }

  async messages(after: number, signal: AbortSignal, fullScan = false) {
    // An explicit history check must also see a restored server that has
    // fallen behind the live cursor, even while the socket still looks healthy.
    if (!fullScan && this.connected && after === this.tail) return [];
    if (!fullScan && this.records.has(after + 1)) {
      const result:Publication[] = [];
      for (let n = after + 1; result.length < 100 && this.records.has(n); n++) result.push(this.records.get(n)!);
      if (result.length === 100 || result[result.length-1].seq === this.tail) return result;
    }
    const page = await this.request<Publication[]>('/messages?after=' + after + '&compact=1' + (this.polling && !fullScan ? '&poll=1' : ''), signal);
    if (!Array.isArray(page) || page.some((row,i) => row.seq !== after+i+1)) throw new Error(translate('讨论消息游标不连续，请重新同步。'));
    // During catch-up the stream is connected before the last page has been read.
    if (page.length < 100) this.resume(after + page.length);
    return page;
  }
  private receive(frame: string, changed: () => void) {
    if (frame.startsWith('event: catchup')) {
      this.tail = -1;
      this.records.clear();
      changed();
      return;
    }
    if (frame === ': connected' || frame === ': keepalive') return;
    if (!frame.startsWith('event: batches\n')) throw new Error(translate('无法识别实时推送。'));
    const rows = JSON.parse(frame.slice(frame.indexOf('data: ') + 6)) as Publication[];
    for (const record of rows) {
      if (!Number.isSafeInteger(record.seq) || record.seq < 1) throw new Error(translate('讨论消息游标无效。'));
      this.records.set(record.seq, record);
      this.resume(record.seq);
    }
    while (this.records.size > 500) this.records.delete(this.records.keys().next().value!);
    changed();
  }
  // The workbench advances its persistent cursor only after the corresponding messages are saved.
  async listen(signal: AbortSignal, changed: () => void, connection: (state: GitLiveConnection) => void) {
    let grace: ReturnType<typeof setTimeout> | undefined;
    let active: AbortController | undefined;
    let resume: (() => void) | undefined;
    let away = false;
    const pause = () => {
      clearTimeout(grace);
      active?.abort();
    };
    const visible = () => {
      clearTimeout(grace);
      if (document.hidden) grace = setTimeout(pause,hiddenGrace);
      else if (!away) resume?.();
    };
    const hide = () => { away = true; pause(); };
    const show = () => { away = false; visible(); };
    document.addEventListener('visibilitychange',visible);
    window.addEventListener('pagehide',hide);
    window.addEventListener('pageshow',show);
    let first = true;
    try {
      while (!signal.aborted) {
        if (!first || document.hidden) {
          await new Promise<void>(resolve => {
            const done = () => { signal.removeEventListener('abort',done); resolve(); };
            resume = done;
            signal.addEventListener('abort',done,{once:true});
            if ((!document.hidden && !away) || signal.aborted) done();
          });
          resume = undefined;
          if (signal.aborted) break;
          connection('connecting');
          changed();
        }
        first = false;
        active = new AbortController();
        await this.stream(AbortSignal.any([signal,active.signal]), changed, connection);
      }
    } finally {
      clearTimeout(grace);
      document.removeEventListener('visibilitychange',visible);
      window.removeEventListener('pagehide',hide);
      window.removeEventListener('pageshow',show);
    }
  }

  private async stream(signal: AbortSignal, changed: () => void, connection: (state: GitLiveConnection) => void) {
    let backoff = 1000;
    while (!signal.aborted) {
      const attempt = new AbortController();
      const expire = () => attempt.abort();
      let timeout = setTimeout(expire, streamTimeout);
      try {
        const response = await fetch(this.url + '/events?after=' + Math.max(0,this.tail) + '&compact=1', {
          headers:this.headers(), signal:AbortSignal.any([signal, attempt.signal]), redirect:'error', credentials:'omit', cache:'no-store',
        });
        if (response.status===429 && response.headers.get('X-Gonglun-Stream-Mode')==='poll') {
          clearTimeout(timeout);
          await response.body?.cancel().catch(()=>{});
          const seconds=Math.max(30,Math.min(900,Number(response.headers.get('Retry-After')) || 180));
          this.polling=true;
          connection('polling');
          await waitForReconnect(seconds*1000*(1+Math.random()*.5),signal);
          this.polling=false;
          continue;
        }
        if (!response.ok) await response.body?.cancel().catch(()=>{});
        if (!response.ok || !response.body) throw new Error(translate('讨论连接中断。'));
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let pending = '';
        try {
          for (;;) {
            const chunk = await reader.read();
            if (chunk.done) break;
            pending += chunk.value;
            let end;
            while ((end = pending.indexOf('\n\n')) >= 0) {
              this.receive(pending.slice(0,end), changed);
              pending = pending.slice(end+2);
              clearTimeout(timeout);
              timeout = setTimeout(expire, streamTimeout);
              if (!this.connected) {
                this.connected = true;
                connection('connected');
              }
              backoff = 1000;
            }
          }
        } finally { await reader.cancel().catch(() => {}); }
      } catch {
        // A failed stream can still catch up via the authenticated messages endpoint.
      } finally {
        clearTimeout(timeout);
        attempt.abort();
      }
      const wasConnected = this.connected;
      this.connected = false;
      if (signal.aborted) return;
      connection('reconnecting');
      if (wasConnected) changed();
      // Spread out retries when a busy room loses its connections together.
      await waitForReconnect(backoff * (0.5 + Math.random() * 0.5), signal);
      backoff = Math.min(30_000, backoff*2);
    }
  }
}
