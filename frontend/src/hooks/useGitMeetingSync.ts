import { translate } from '../i18n/messages';
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ExportData } from '../api/client';
import { appendedMeetingDelta, exportMeetingDelta, reconcileMeetingRecords, type MeetingEditConfirmation, type MeetingRecords } from '../utils/meetingExchange';
import { GitHubRequestError, type GitMeetingDelta } from '../utils/gitMeetingTransport';
import { gitMeetingAccount, gitMeetingBinding, gitMeetingToken, subscribeGitCredentials } from '../utils/gitMeetingSession';
import { publishCloudMeetingDelta } from '../utils/publishCloudMeetingDelta';
import { hasGitHubHostedAuth } from '../utils/githubHostedAuth';
import { GitMeetingComments, gitMeetingIssueUrl, type GitMeetingCommentCursor, type GitMeetingReadPage } from '../utils/gitMeetingComments';
import { getExportCacheReference, loadGitMeetingCheckpoint, saveGitMeetingCheckpoint } from '../utils/exportViewerCache';
import { GitRepositoryPoints, type GitPointsPolicy, type GitPointsView } from '../utils/gitRepositoryPoints';
import { GitHistoryBehind, gitCatchUpDelay, type GitLiveConnection } from '../utils/gitLiveClient';
import { forgetPendingGitDelta, gitMeetingPendingKey } from '../utils/gitMeetingRetry';
import { PointHistoryConflict, publicationId } from '@gonglun/core';
import { useGitUsageClock } from './useGitUsageClock';

type Save = (next: ExportData, expected: ExportData) => Promise<void>;
type Writer = (delta: GitMeetingDelta) => Promise<MeetingEditConfirmation>;
type Status = { failed: boolean; pending: boolean; message: string; live?: GitLiveConnection };
const streamMessages = {
  get connecting() { return translate('正在连接 Git 实时推送…'); },
  get connected() { return translate('Git 实时推送已连接'); },
  get reconnecting() { return translate('实时推送正在重连，期间从公论后端定期补读已结算的发言。'); },
  get polling() { return translate('实时连接已满，每 15 到 25 秒同步一次，空出名额后自动重试连接。'); },
};
const writers = new Map<string, Writer>();
const policyKey = (policy?:GitPointsPolicy|null) => policy && [policy.version, policy.activatedAt, policy.service?.since].join('/');

function requireWriteCredential(token: string) {
  if (!token) throw new Error(hasGitHubHostedAuth()
    ? translate('要发言，请在“会议交换”中用此讨论的 GitHub 成员账号授权，或连接自己的令牌。')
    : translate('要发言，请先在“会议交换”中连接可读写 Issues 的 GitHub 令牌。'));
}

export async function confirmGitMeetingEdit(candidate: ExportData, expected: ExportData): Promise<MeetingEditConfirmation | false> {
  const binding = gitMeetingBinding(expected);
  if (!binding) return false;
  const appended = await appendedMeetingDelta(candidate,expected);
  const delta = appended ?? await exportMeetingDelta(candidate);
  if (delta.meetingId !== expected.meeting?.id || delta.baseHash !== expected.meeting.baseHash) throw new Error(translate('已切换讨论，请重新发送。'));
  const known = !appended && new Set(expected.messages.map(message => message.id));
  const added = known ? delta.entries.filter(entry => !known.has(entry.id)) : delta.entries;
  if (!added.length) return false;
  requireWriteCredential(gitMeetingToken(binding.source.repository));
  const account = gitMeetingAccount(binding.source.repository);
  if (!account || added.some(entry => entry.speaker !== account.login || entry.speakerId !== account.speakerId))
    throw new Error(translate('GitHub 发言账号已变化，请使用当前连接的账号重新发送。'));
  const write = writers.get(binding.key);
  if (!write) throw new Error(translate('Git 仓库尚未连接，请稍后再发送。'));
  return write({ ...delta, entries: added });
}

export function useGitMeetingSync(data: ExportData, onSave: Save) {
  const binding = gitMeetingBinding(data);
  const key = binding?.key, repository = binding?.source.repository, issue = binding?.source.issue;
  const token = useSyncExternalStore(subscribeGitCredentials, () => repository ? gitMeetingToken(repository) : '');
  const account = useSyncExternalStore(subscribeGitCredentials, () => gitMeetingAccount(repository));
  const latest = useRef({ data, onSave });
  const [report, setReport] = useState<Status | null>(null);
  const [points, setPoints] = useState<GitPointsView>();
  // No quote can also mean the wallet is still loading or failed to load.
  const [unmeteredRoom, setUnmeteredRoom] = useState<string>();
  const refresh = useRef<() => void>(() => {});
  const refreshPoints = useRef<(force?: boolean) => void>(() => {});
  useLayoutEffect(() => { latest.current = { data, onSave }; }, [data, onSave]);
  useLayoutEffect(() => {
    const meeting = latest.current.data.meeting;
    const reference = getExportCacheReference(latest.current.data);
    setPoints(undefined);
    setUnmeteredRoom(undefined);
    if (!key || !repository || !issue || !meeting || !reference) { setReport(null); return; }
    const transport = new GitMeetingComments({ repository, issue }, token, account?.id);
    const ledger = new GitRepositoryPoints({repository, issue}, token);
    let policy: GitPointsPolicy | null = null;
    let displayedPolicy: string | undefined;
    let issueCreatedAt: string | undefined;
    let liveStream=false;
    let connection: GitLiveConnection = 'connecting';
    let streamTimer:number|undefined;
    const sourceUrl = gitMeetingIssueUrl({repository, issue});
    const stop = new AbortController();
    const { signal } = stop;
    let cursor: GitMeetingCommentCursor | undefined;
    let durable = latest.current.data;
    const savedCursor = loadGitMeetingCheckpoint(latest.current.data).catch(() => undefined);
    let reading = false, queued = false, nextAuditAt = 0, timer: number | undefined;
    let displayedProofs = ledger.recoveredProofs;
    let history: { baseline: ExportData; records: MeetingRecords;
      checkpoint?: GitMeetingCommentCursor; pages: number; hasMore: boolean } | undefined;
    function status(message: string, failed = false, live?: GitLiveConnection, pending = live === 'connecting') {
      if (!signal.aborted) setReport(old => old?.message === message && old.failed === failed && old.live === live && old.pending === pending ? old : { message, failed, live, pending });
    }
    function progress(message: string) { status(message, false, undefined, true); }
    function streamStatus(next: GitLiveConnection) {
      if (signal.aborted) return;
      if (next === 'polling' && connection !== next && !document.hidden && !reading) {
        window.clearTimeout(timer);
        timer = window.setTimeout(pull,gitCatchUpDelay());
      }
      connection = next;
      // Keep a pending history scan or a sync error visible until the next successful pull.
      setReport(old => old?.live && old.live !== next ? { message: streamMessages[next], failed: false, live: next, pending: next === 'connecting' } : old);
    }
    const interval = token ? 10_000 : 150_000;
    let retry = interval, retryAfter = 0;
    async function checkRoom(full = false) {
      const room = await transport.open(signal);
      if (room.id !== meeting!.id || room.baseHash !== meeting!.baseHash) throw new Error(translate('无法识别这场讨论，Issue 中的讨论编号已改变。'));
      const active = await ledger.policy(signal);
      signal.throwIfAborted();
      setUnmeteredRoom(active ? undefined : key);
      if (active) await ledger.refresh(signal, full);
      signal.throwIfAborted();
      if (policyKey(active) !== policyKey(policy)) { history = undefined; nextAuditAt = 0; }
      policy = active;
      issueCreatedAt = room.issueCreatedAt;
      if (!active) { displayedPolicy = undefined; setPoints(undefined); }
    }
    function livePosition(value?: GitMeetingCommentCursor) {
      if (!ledger.live || value?.mode !== 'points' || value.source !== sourceUrl || value.meetingId !== meeting!.id ||
          value.serviceSince !== ledger.live.binding.since || !Number.isSafeInteger(value.page) || value.page <= 0 ||
          !Number.isSafeInteger(value.offset) || value.offset < 0 || value.offset >= 25) return;
      const position = (value.page-1)*25 + value.offset;
      return Number.isSafeInteger(position) ? position : undefined;
    }
    async function readPage(stored: unknown, fullScan = false): Promise<GitMeetingReadPage> {
      if (!policy) return transport.readSince(meeting!, stored, signal);
      const initial = { source: sourceUrl, meetingId: meeting!.id, mode: 'points' as const, page: 1, offset: 0 };
      const cursor = stored as GitMeetingCommentCursor | undefined;
      if (cursor?.mode === 'points' && cursor.source === sourceUrl && cursor.meetingId === meeting!.id &&
          Number.isSafeInteger(cursor.page) && cursor.page > 0 && Number.isSafeInteger(cursor.offset) && cursor.offset >= 0)
        return ledger.readPaid(meeting!, cursor, signal, fullScan);
      if (issueCreatedAt && Date.parse(issueCreatedAt) >= Date.parse(policy.activatedAt)) return ledger.readPaid(meeting!, initial, signal, fullScan);
      const legacy = await transport.readSince(meeting!, stored, signal, policy.activatedAt);
      return legacy.hasMore ? legacy : { ...legacy, checkpoint: initial, hasMore: true };
    }
    async function updatePoints() {
      const current = policy;
      if (!current) return;
      const next = await ledger.view(current, account, signal);
      if (!signal.aborted && policyKey(policy) === policyKey(current)) {
        displayedPolicy = policyKey(next.policy)!;
        setPoints(old => ({...next, latest: next.latest ?? (old?.client === ledger ? old.latest : undefined)}));
      }
    }
    async function applyRecords(records: MeetingRecords, baseline?: ExportData) {
      signal.throwIfAborted();
      const current = latest.current;
      const merged = reconcileMeetingRecords(current.data, records, baseline);
      if (merged.added) await current.onSave(merged.data, current.data);
      signal.throwIfAborted();
      durable = merged.added ? merged.data : current.data;
      // A fast next page can arrive before React publishes the committed revision.
      if (merged.added && latest.current === current && getExportCacheReference(durable)) {
        latest.current = { ...current, data:durable };
      }
    }
    async function readIncrement(previous: unknown) {
      let page = await readPage(previous);
      if (!ledger.live || !page.hasMore) return page;
      // Bound each catch-up commit even when a room has years of history.
      const entries = [...page.delta.entries], gitComments = [...page.gitComments ?? []];
      const start = performance.now();
      for (let n = 1; n < 5 && page.hasMore && entries.length < 500 && performance.now()-start < 1500 && !document.hidden; n++) {
        if (page.checkpoint.mode !== 'points' || page.checkpoint.serviceSince !== ledger.live.binding.since) break;
        page = await readPage(page.checkpoint);
        entries.push(...page.delta.entries);
        if (page.gitComments) gitComments.push(...page.gitComments);
      }
      return {...page, delta:{ ...page.delta, entries }, gitComments};
    }
    async function readHistory(ledgerChecked = false): Promise<GitMeetingCommentCursor> {
      if (!history) {
        progress(translate('正在读取 GitHub 历史消息…'));
        const baseline = latest.current.data;
        if (!ledgerChecked) await checkRoom(true);
        if (policy && displayedPolicy !== policyKey(policy)) await updatePoints();
        const saved = await savedCursor as GitMeetingCommentCursor | undefined;
        const position = livePosition(saved);
        if (!cursor && ledger.live && baseline.messages.length && saved && position !== undefined) {
          ledger.live.resume(position);
          nextAuditAt = Infinity;
          queued = true;
          return saved;
        }
        history = { baseline, records: { entries: [] }, pages: 0, hasMore: true };
      }
      // Retain verified pages across a timeout or rate-limit window. Only a complete
      // scan can establish that a previously visible comment was edited or removed.
      const scan = history;
      while (scan.hasMore) {
        signal.throwIfAborted();
        progress(translate('正在读取 GitHub 历史消息，第 {0} 页…', scan.pages + 1));
        const page = await readPage(scan.checkpoint, true);
        if (history !== scan) return readHistory();
        scan.records.entries.push(...page.delta.entries);
        if (page.delta.modified?.length) (scan.records.modified ??= []).push(...page.delta.modified);
        if (page.gitComments?.length) (scan.records.gitComments ??= []).push(...page.gitComments);
        scan.pages++;
        scan.checkpoint = page.checkpoint;
        scan.hasMore = page.hasMore;
        // Fresh central ledgers are append-only. Commit the first page and then
        // continue via the ordinary durable cursor instead of retaining the room twice.
        if (scan.pages === 1 && scan.hasMore && !scan.baseline.messages.length && ledger.live &&
            page.checkpoint.mode === 'points' && page.checkpoint.serviceSince === ledger.live.binding.since) {
          queued = true;
          break;
        }
        if (scan.pages === 1 && scan.hasMore && !scan.baseline.messages.length &&
            (page.delta.entries.length || page.delta.modified?.length)) await applyRecords(scan.records);
      }
      // Even a manual full refresh cannot supersede a longer committed history
      // from the same service with a shorter, restored database.
      const previous = livePosition(cursor), next = livePosition(scan.checkpoint);
      if (previous !== undefined && next !== undefined && next < previous) {
        history = undefined;
        nextAuditAt = Infinity;
        throw new GitHistoryBehind(translate('本机的讨论进度超过了服务器，请联系管理员核对归档。'));
      }
      await applyRecords(scan.records, scan.baseline);
      displayedProofs = ledger.recoveredProofs;
      // Leave room in the request budget for incremental reads while a large Issue is open.
      nextAuditAt = ledger.live ? Infinity : Date.now() + Math.max(300_000, (scan.pages + ledger.auditPages + 1) * interval);
      history = undefined;
      return scan.checkpoint!;
    }
    async function pull() {
      if (signal.aborted || document.hidden) return;
      if (reading) { queued = true; return; }
      if (Date.now() < retryAfter) {
        window.clearTimeout(timer);
        timer = window.setTimeout(pull, retryAfter - Date.now());
        return;
      }
      reading = true;
      window.clearTimeout(timer);
      try {
        const full = !!history || Date.now() >= nextAuditAt;
        const previous = full ? undefined : cursor ?? await savedCursor;
        let hasMore = false;
        if (full) cursor = await readHistory();
        else {
          const activation = policyKey(policy);
          if (policy) await ledger.refresh(signal);
          if (activation !== policyKey(policy)) { queued = true; return; }
          if (policy && displayedProofs !== ledger.recoveredProofs) cursor = await readHistory(true);
          else {
            const page = await readIncrement(previous);
            if (activation !== policyKey(policy)) { queued = true; return; }
            if (page.delta.entries.length || page.delta.modified?.length || page.gitComments?.length)
              await applyRecords({ ...page.delta, gitComments: page.gitComments });
            cursor = page.checkpoint;
            hasMore = page.hasMore;
          }
        }
        signal.throwIfAborted();
        if (full || JSON.stringify(previous) !== JSON.stringify(cursor)) {
          await saveGitMeetingCheckpoint(reference!, cursor, signal, durable).catch(() => undefined);
          const position = livePosition(cursor);
          if (position !== undefined) ledger.live?.committed(position);
        }
        queued ||= hasMore;
        await updatePoints();
        if(ledger.live&&!liveStream&&!queued){
          liveStream=true;
          void ledger.live.listen(signal,()=>{
            if (streamTimer === undefined) streamTimer = window.setTimeout(() => {
              streamTimer = undefined; void pull();
            }, 50);
          }, streamStatus).catch(() => { liveStream = false; streamStatus('reconnecting'); });
        }
        retry = connection==='polling' ? gitCatchUpDelay() : interval;
        if (hasMore) progress(translate('正在补读 GitHub 讨论…'));
        else if (ledger.live) status(streamMessages[connection], false, connection);
        else status(token ? translate('GitHub 讨论已连接') : translate('GitHub 讨论已连接 · 匿名只读'));
      } catch (error) {
        if (!signal.aborted && policy) {
          setPoints(undefined);
          displayedPolicy = undefined;
          // Central history is append-only. A failed incremental read, wallet check or
          // local save should retry the committed cursor, even after a network outage.
          if (livePosition(cursor) === undefined) nextAuditAt = 0;
        }
        retry = Math.min(15 * 60_000, retry * 2);
        if (error instanceof GitHubRequestError && error.retryAt) {
          retryAfter = error.retryAt;
          retry = Math.max(retry, retryAfter - Date.now());
        }
        const message = error instanceof Error ? error.message : translate('读取 Git 仓库失败。');
        status(history?.pages && history.hasMore
          ? translate('{0} 保持讨论打开，稍后会从第 {1} 页继续。', message, history.pages + 1) : message, true);
        if (!signal.aborted && error instanceof PointHistoryConflict && error.editedComments.length) {
          try {
            // Annotate only already witnessed messages. The disputed ledger cannot authorize new entries.
            await applyRecords({ entries: [], gitComments: error.editedComments.map(id => ({
              origin: { url: sourceUrl + '#issuecomment-' + id, edited: true }, entries: [], modified: [],
            })) });
          } catch { status(message + translate(' 本机未能保存发言的修改提示。'), true); }
        }
      } finally {
        reading = false;
        if (!signal.aborted && !document.hidden) {
          timer = window.setTimeout(pull, queued ? 0 : retry);
          queued = false;
        }
      }
    }
    const write: Writer = async delta => {
      requireWriteCredential(token);
      if (!account) throw new Error(translate('请重新连接 GitHub 账号后发言。'));
      try {
        // The live client can already exist when the initial wallet check failed.
        if (!policy?.service) await checkRoom();
        const billing = policy;
        if (billing && delta.entries.some(entry => entry.speakerTitle)) {
          throw new Error(translate('本仓库已启用贡献点，不能使用自选爵位。请查看费用后重新发送。'));
        }
        if (billing && displayedPolicy !== policyKey(billing)) {
          await updatePoints();
          throw new Error(translate('本仓库已启用贡献点，每条文字或关系收取 ') + billing.fee + translate(' 点。请查看工作台费用后发送。'));
        }
        const archiveKey = key + ':' + account.id + (billing ? ':points:' + billing.version + ':' + billing.activatedAt : '');
        const receipt = await publishCloudMeetingDelta(delta, {
          provider: 'GitHub', prepare: batch => transport.prepare(batch),
          // A pull can see a POST whose acknowledgement was lost. Keep its retry
          // identity until the submitting draft has received its assigned IDs.
          archiveKey, signal,
          append: batch => billing ? ledger.publish(batch, billing, account.id, signal) : transport.append(batch, signal),
          readForRetry: async prior => {
            if (billing) {
              const decision = await ledger.receipt(account.id, publicationId(prior), signal);
              if (!decision) return [];
              if (decision.issue !== issue || JSON.stringify(decision.entries) !== JSON.stringify(prior.entries.map(e => e.id)))
                throw new Error(translate('发言编号已用于另一笔请求，请重新发送。'));
              if (!decision.accepted) {
                forgetPendingGitDelta(await gitMeetingPendingKey(archiveKey, prior), prior);
                throw new Error(translate('仓库未接受发言：') + decision.reason);
              }
              return prior.entries;
            }
            const ids = new Set(prior.entries.map(row => row.id));
            const local = await exportMeetingDelta(latest.current.data);
            const matching = local.entries.filter(row => ids.has(row.id));
            if (matching.length === ids.size) return matching;
            // An incremental cursor can already be past an unacknowledged POST.
            let previous: GitMeetingCommentCursor | undefined;
            for (;;) {
              const update = await transport.readSince(meeting, previous, signal);
              matching.push(...update.delta.entries.filter(row => ids.has(row.id)));
              if (!update.hasMore) return matching;
              previous = update.checkpoint;
            }
          },
        });
        signal.throwIfAborted();
        return billing ? { ...receipt, queued: true } : receipt;
      } catch (error) {
        status(error instanceof Error ? error.message : translate('GitHub 未确认此次发言。'), true);
        throw error;
      } finally {
        void pull();
      }
    };
    writers.set(key, write);
    refresh.current = () => { nextAuditAt = 0; void pull(); };
    refreshPoints.current = (force = true) => { if (force) ledger.live?.refreshWallet(); void pull(); };
    progress(translate('正在连接 GitHub 讨论…'));
    const onVisibility = () => { if (document.hidden) window.clearTimeout(timer); else void pull(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', pull);
    void pull();
    return () => {
      stop.abort();
      window.clearTimeout(streamTimer);
      if (writers.get(key) === write) writers.delete(key);
      window.clearTimeout(timer);
      refresh.current = () => {};
      refreshPoints.current = () => {};
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', pull);
    };
  }, [key, repository, issue, token, account]);
  const activePoints = points?.client.source.repository === repository && points?.client.source.issue === issue &&
    points?.user?.id === account?.id ? points : undefined;
  const usage = useGitUsageClock(activePoints,()=>refreshPoints.current(false));
  return binding && { ...binding, report, authenticated: !!token, syncNow: () => refresh.current(),
    unmetered: unmeteredRoom === binding.key,
    points: activePoints && { ...activePoints, clockStatus:usage },
    refreshPoints: () => refreshPoints.current() };
}
