import { translate } from '../i18n/messages';
import { useErrorNotice, useTranslation } from '../i18n/useTranslation';
import { useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ExportData } from '../api/client';
import { createMeetingStart, exportMeetingDelta, importMeetingDelta, MAX_MEETING_BYTES } from '../utils/meetingExchange';
import { downloadExport } from '../utils/saveExport';
import { blobBytes } from '../utils/streamJsonArchive';
import { supportsDirectoryPicker } from '../utils/directoryPicker';
import { useMeetingDirectorySync } from '../hooks/useMeetingDirectorySync';
import type { useLocalCommentFeed } from '../hooks/useLocalCommentFeed';
import { LocalCommentReview } from './LocalCommentReview';
import { LivePresenter } from './LivePresenter';
import { useWpsMeetingSync } from '../hooks/useWpsMeetingSync';
import { useFeishuMeetingSync } from '../hooks/useFeishuMeetingSync';
import { useMailMeetingSync } from '../hooks/useMailMeetingSync';
import MailMeetingExchange from './MailMeetingExchange';
import { feishuJoinLink } from '../utils/feishuMeetingSource';
import { feishuDocumentHost } from '../utils/feishuDocumentAccess';
import { useGitMeetingSync } from '../hooks/useGitMeetingSync';
import { gitMeetingToken, setGitMeetingToken, type GitHubAccess } from '../utils/gitMeetingSession';
import { authenticatedGitHubAccount } from '../utils/gitMeetingTransport';
import { useGitHubAuthorization } from '../hooks/useGitHubAuthorization';
import { GitHubAccessField, GitTokenField } from './GitHubAccessFields';
import { GitIssueCreationUnconfirmed, gitMeetingIssueUrl, type GitMeetingCommentSource } from '../utils/gitMeetingComments';
import { createGitIssueDocument, openGitIssueDocument } from '../utils/gitMeetingIssueDocument';
import { prepareMeetingViewer } from '../utils/prepareMeetingViewer';
import { createExportViewerState } from '../utils/exportViewerSession';
import GitRepositoryIssues from './GitRepositoryIssues';
import GitPointsWallet from './GitPointsWallet';
import { GitLiveSetup } from './GitMeetingGuide';
import { dialogStyles } from './dialogStyles';
import PromptModal from './PromptModal';
import FeishuSetupDialog from './FeishuSetupDialog';

type GitIssueAction = 'authorize' | 'open' | 'create';
const gitStreamLabels = { get connecting() { return translate('连接中'); }, get connected() { return translate('实时'); }, get reconnecting() { return translate('重连中'); }, get polling() { return translate('定时同步'); } };

function GitMeetingAccess({ git, meetingId }: { git: NonNullable<ReturnType<typeof useGitMeetingSync>>; meetingId?: string }) {
  const t = useTranslation();
  const [token, setToken] = useState('');
  const [notice, setNotice] = useState('');
  const { repository } = git.source;
  const issueUrl = gitMeetingIssueUrl(git.source, meetingId);
  const [access, setAccess] = useState<GitHubAccess>('public');
  const [action, setAction] = useState<GitIssueAction | null>(null);
  const busy = action !== null;
  const [authError, setAuthError] = useState('');
  const [browsing, setBrowsing] = useState(false);
  const [issueTitle, setIssueTitle] = useState<string | null>(null);
  const [createdIssue, setCreatedIssue] = useState<GitMeetingCommentSource>();
  const navigate = useNavigate();
  const credential = gitMeetingToken(repository);
  const operation = useRef<AbortController | null>(null);
  const auth = useGitHubAuthorization(true, access);
  useLayoutEffect(() => () => operation.current?.abort(), []);
  async function run(nextAction: GitIssueAction, work: (signal: AbortSignal) => Promise<void>) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setAction(nextAction); setAuthError('');
    try {
      await work(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) setAuthError(error instanceof Error ? error.message : t('GitHub 操作失败。'));
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setAction(null);
    }
  }
  function connect(personalToken?: string) {
    return run('authorize', async signal => {
      const granted = personalToken ?? await auth.connect(signal, git.authenticated);
      const account = await authenticatedGitHubAccount(granted, signal);
      signal.throwIfAborted();
      setGitMeetingToken(repository, granted, account);
      setToken('');
    });
  }
  async function enterIssue(start: ExportData, source: GitMeetingCommentSource, signal: AbortSignal) {
    const { data, navigation } = await prepareMeetingViewer(start, source, signal);
    signal.throwIfAborted();
    window.dispatchEvent(new Event('prepare-export-viewer'));
    navigate('/viewer', { state: createExportViewerState(data, navigation) });
  }
  function switchIssue(source: GitMeetingCommentSource) {
    return run('open', async signal => enterIssue(await openGitIssueDocument(source, credential, signal), source, signal));
  }
  function createIssue() {
    if (!credential || !issueTitle?.trim()) return;
    return run('create', async signal => {
      try {
        const { start, source } = await createGitIssueDocument(repository, issueTitle.trim(), credential, signal);
        signal.throwIfAborted();
        const invitation = { ...source, expectedMeetingId: start.meeting?.id };
        setCreatedIssue(invitation);
        setIssueTitle(null);
        await enterIssue(start, invitation, signal);
      } catch (error) {
        // Remount the repository list when GitHub may already have created the Issue.
        if (!signal.aborted && error instanceof GitIssueCreationUnconfirmed) setIssueTitle(null);
        throw error;
      }
    });
  }
  return <>
    <strong>{t('GitHub 讨论 · Issue #{0}', git.source.issue)}</strong>
    <a href={issueUrl} target="_blank" rel="noreferrer" style={{ overflowWrap: 'anywhere' }}>{issueUrl}</a>
    {git.points && <GitPointsWallet key={repository + ':' + (git.points.user?.id ?? '')} view={git.points} refresh={git.refreshPoints} />}
    {!git.points?.policy.service && <GitLiveSetup />}
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      <button type="button" style={dialogStyles.button} onClick={git.syncNow}>{t('立即同步')}</button>
      <button type="button" style={dialogStyles.button} aria-expanded={browsing}
        onClick={() => setBrowsing(!browsing)}>{t('查看仓库其他 Issues')}</button>
      <button type="button" style={dialogStyles.button} onClick={async () => {
        try {
          await navigator.clipboard.writeText(issueUrl);
          setNotice(t('已复制讨论链接，可发给参与者。'));
        } catch { setNotice(t('请复制上方讨论链接给参与者。')); }
      }}>{t('复制加入信息')}</button>
    </div>
    {browsing && (issueTitle === null ? <GitRepositoryIssues repository={repository} token={credential} current={git.source.issue}
      disabled={busy} onOpen={source => void switchIssue(source)} onNewIssue={() => {
        setCreatedIssue(undefined); setAuthError(''); setIssueTitle('');
      }} /> : <form aria-label={t('新建讨论 Issue')} className="git-meeting-form" onSubmit={event => { event.preventDefault(); void createIssue(); }}>
      <strong>{t('在 {0} 创建讨论', new URL(repository).pathname.slice(1))}</strong>
      <label className="git-meeting-label">{t('新 Issue 标题')}<input autoFocus required maxLength={200} value={issueTitle} disabled={busy} style={dialogStyles.input}
          onChange={event => setIssueTitle(event.target.value)} />
      </label>
      {!credential && <small>{t('请先在下方连接有 Issues 写权限的 GitHub 账号。')}</small>}
      <div className="git-issue-actions">
        <button type="submit" style={dialogStyles.primaryButton} disabled={busy || !credential || !issueTitle.trim()}>
          {action === 'create' ? t('正在创建 Issue…') : t('创建并进入讨论')}</button>
        <button type="button" style={dialogStyles.button} disabled={busy} onClick={() => setIssueTitle(null)}>{t('返回 Issues')}</button>
      </div>
    </form>)}
    {browsing && createdIssue && !busy && <button type="button" style={dialogStyles.button}
      onClick={() => void switchIssue(createdIssue)}>{t('进入已创建的 Issue #{0}', createdIssue.issue)}</button>}
    {notice && <small role="status">{notice}</small>}
    {git.report && <small role={git.report.failed ? 'alert' : 'status'}>{git.report.message}
      {git.report.live && !git.authenticated && t(' · 匿名只读')}</small>}
    {auth.enabled && <>
      <GitHubAccessField access={access} onChange={setAccess} disabled={busy} />
      <button type="button" style={dialogStyles.button} disabled={busy || !auth.ready} onClick={() => void connect()}>
        {action === 'authorize' ? t('正在授权…') : git.authenticated ? t('重新授权 GitHub') : t('连接 GitHub 以发言')}
      </button>
      {auth.error && <span role="alert">{auth.error} <button type="button" onClick={auth.retry}>{t('重试加载授权')}</button></span>}
    </>}
    {authError && <span role="alert">{authError}</span>}
    <details>
      <summary>{auth.enabled ? t('使用个人访问令牌') : git.authenticated ? t('管理当前页面的 GitHub 令牌') : t('连接 GitHub 令牌以发言')}</summary>
      <form className="git-meeting-form" onSubmit={event => {
        event.preventDefault();
        if (token.trim()) void connect(token.trim());
      }}>
        <GitTokenField token={token} onChange={setToken} disabled={busy} />
        <button type="submit" style={dialogStyles.button} disabled={!token.trim() || busy}>{t('连接令牌')}</button>
        {git.authenticated && <button type="button" style={dialogStyles.button} disabled={busy}
          onClick={() => { setGitMeetingToken(repository, ''); setToken(''); }}>{t('清除此仓库的令牌')}</button>}
      </form>
    </details>
  </>;
}

function ActiveMeetingSetup({ retry }: { retry: () => Promise<void> | undefined }) {
  const t = useTranslation();
  const [open, setOpen] = useState(true);
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState('');
  async function reconnect() {
    setChecking(true);
    try {
      await retry();
      setMessage(t('服务器仍未加载飞书凭证，请确认服务端配置。'));
    } finally { setChecking(false); }
  }
  return <>
    {!open && <button type="button" style={dialogStyles.button} onClick={() => { setMessage(''); setOpen(true); }}>{t('查看飞书配置步骤')}</button>}
    <FeishuSetupDialog open={open} checking={checking} retryMessage={message} onClose={() => setOpen(false)} onRetry={() => void reconnect()} />
  </>;
}

export type GitComposerState = { archiveId: string; unmetered: boolean; quote?: { fee: number; available?: number } };
export default function OfflineMeetingExchange({ data, onSave, viewerInstanceKey, accountName, onGitComposerChange, commentFeed }: {
  commentFeed?: ReturnType<typeof useLocalCommentFeed>;
  data: ExportData; onSave(data: ExportData, expected?: ExportData): Promise<void>; viewerInstanceKey?: string; accountName?: string;
  onGitComposerChange?(state?: GitComposerState): void;
}) {
  const t = useTranslation();
  const git = useGitMeetingSync(data, onSave);
  const archiveId = git?.key, fee = git?.points?.policy.fee, available = git?.points?.balance?.available;
  const unmetered = git?.unmetered === true;
  // The sync hook registers the writer in its layout effect, including for unmetered Issues.
  useLayoutEffect(() => {
    if (!archiveId || !onGitComposerChange) return;
    onGitComposerChange({ archiveId, unmetered, quote: fee ? { fee, available } : undefined });
    return () => onGitComposerChange(undefined);
  }, [archiveId, unmetered, fee, available, onGitComposerChange]);
  const wps = useWpsMeetingSync(data, onSave);
  const feishu = useFeishuMeetingSync(data, onSave, accountName);
  const mail = useMailMeetingSync(data,onSave);
  const sync = useMeetingDirectorySync(data, onSave, viewerInstanceKey, !git && !wps && !feishu && !mail);
  const report = mail?.report ?? feishu?.report ?? git?.report ?? wps ?? sync.report;
  const syncLabel = report?.failed ? t('待同步') : mail?.report.waiting ? t('等待归档回信')
    : git?.report?.live ? gitStreamLabels[git.report.live] : t('自动');
  const feishuLink = feishu && feishuJoinLink(feishu.source, feishu.invite, feishuDocumentHost(feishu.source));
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useErrorNotice(), [notice, setNotice] = useState('');
  const lock = useRef(false), trigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (open) closeButton.current?.focus({ preventScroll: true }); }, [open]);
  const close = () => { setOpen(false); trigger.current?.focus(); };
  async function run(work: () => Promise<string>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(''); setNotice('');
    try { setNotice(await work()); }
    catch (cause) { setError(cause instanceof Error ? cause : '会议文件处理失败'); }
    finally { lock.current = false; setBusy(false); }
  }
  const save = (value: unknown, name: string) => {
    const file = new Blob([JSON.stringify(value)], { type: 'application/json' });
    if (file.size > MAX_MEETING_BYTES) throw new Error(t('会议文件超过 32 MiB，无法交换。'));
    downloadExport(file, name);
  };
  return <>
    {commentFeed && <LivePresenter feed={commentFeed} data={data} />}
    <button ref={trigger} type="button" className="workbench-toolbar-action" style={dialogStyles.button}
      aria-haspopup="dialog" aria-expanded={open} aria-label={t('会议交换')} title={mail?.report.message ?? feishu?.report.message ?? git?.report?.message ?? wps?.message ?? (sync.directory ? `${sync.directory.name} · ${sync.report?.message ?? t('等待同步')}` : undefined)}
      onClick={() => { setNotice(''); setError(''); setOpen(true); }}>{mail?.identity.owner ? t('会议交换 · 邀请成员') : t('会议交换')}{(mail || feishu || git || wps || sync.directory) && ' · ' + syncLabel}
      {commentFeed?.active ? t(' · 跟读中') : commentFeed?.error ? t(' · 跟读已停') : null}
      {commentFeed?.active && commentFeed.useModel && !commentFeed.hosting ? (commentFeed.repairs ? t(' · AI 已修正 ') + commentFeed.repairs + t(' 条') : t(' · AI 判读')) : null}</button>
    {commentFeed?.takeDown && <button type="button" className="workbench-toolbar-action" style={dialogStyles.button}
      title={t('从当前讨论移除所选弹幕的原文并撤下关联票数，保留源文件')} onClick={commentFeed.takeDown}>{t('所选弹幕下屏')}</button>}
    {git?.points && !open && <small role="status">{t('仓库贡献点 · 每条 {0} 点', git.points.policy.fee)}{git.points.balance && t(' · 可用 ') + git.points.balance.available + t(' 点')}
      {!!git.points.recovered?.size && t(' · 已从本机凭据恢复 ') + git.points.recovered.size + t(' 条记录')}
      {git.points.backupUnavailable && t(' · 本机恢复凭据未存全')}
      {git.points.pending > 0 && ' · ' + git.points.pending + t(' 笔待核对')}
      {git.points.latest && !git.points.latest.accepted && t(' · 最近请求未入账：') + git.points.latest.reason}</small>}
    {git?.report && !open && (git.report.failed || git.report.pending) &&
      <small role={git.report.failed ? 'alert' : 'status'}>{git.report.message}</small>}
    <PromptModal open={open} title={mail ? t('邮箱讨论') : feishu ? t('飞书云文档同步') : git ? t('Git 仓库同步') : wps ? t('WPS 云文档同步') : t('离线会议交换')} closeOnly confirmButtonRef={closeButton} onConfirm={close}
      dialogProps={{ onKeyDown: event => {
        event.stopPropagation();
        if (event.key === 'Escape') { event.preventDefault(); close(); }
        if (event.key === 'Tab') {
          const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:enabled, input:enabled, select:enabled, a[href], summary')]
            .filter(control => !control.closest('details:not([open])') || control.tagName === 'SUMMARY');
          const first = controls[0], last = controls[controls.length - 1];
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
          if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        }
      } }}
      message={<div style={{ display: 'grid', gap: 10, whiteSpace: 'normal' }}>
        {(mail || feishu || wps) && <small>{t('请在公论内发言。需要改正时，回复原发言即可。')}</small>}
        {mail ? <>
          <small role={mail.report.failed ? 'alert' : 'status'}>{mail.report.message}</small>
          {!!mail.report.delivery?.posts?.length && <ul>{mail.report.delivery.posts.map(post=><li key={post.id}>
            {post.text} · {post.state==='failed' ? post.error : post.state==='sent' ? t('等待归档端确认') : t('待发送')}
          </li>)}</ul>}
          <MailMeetingExchange identity={mail.identity} syncNow={mail.syncNow} />
        </> : feishu && feishuLink ? <>
          <p style={{ margin: 0 }}>{t('发言和回复保存到飞书数据表 {0}，使用当前登录的公论账号署名。', feishu.source.tableId)}</p>
          <small role={feishu.report.failed ? 'alert' : 'status'}>{feishu.report.message}</small>
          <button type="button" style={dialogStyles.button} onClick={feishu.syncNow}>{t('立即同步')}</button>
          <label>{t('讨论链接')}<input readOnly value={feishuLink} onFocus={event => event.currentTarget.select()} style={{ width: '100%' }} /></label>
          <button type="button" style={dialogStyles.button} onClick={() => void run(async () => {
            if (!navigator.clipboard) throw new Error(t('请选择并复制上方讨论链接。'));
            await navigator.clipboard.writeText(feishuLink);
            return t('已复制飞书讨论链接。');
          })}>{t('复制讨论链接')}</button>
        </> : git ? <GitMeetingAccess key={gitMeetingIssueUrl(git.source)} git={git} meetingId={data.meeting?.id} /> : <>
        <p style={{ margin: 0 }}>{wps ? t('公论自动签名，发言和回复会同步到当前 WPS 云表。') : t('会议文件交换本地文字和整条发言之间的回复。发言人使用自填署名。收到文件的人可以阅读并转发其中的发言。')}</p>
        {data.meeting ? <>
          <small>{t('会议编号 {0}', data.meeting.id)}</small>
          {wps && <button type="button" style={dialogStyles.button} onClick={wps.syncNow}>{t('立即同步')}</button>}
          {!wps && (sync.directory ? <>
            <strong>{t('自动同步 · {0}', sync.directory.name)}</strong>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button type="button" style={dialogStyles.button} disabled={sync.syncing} onClick={() => void sync.syncNow()}>{t('立即同步')}</button>
              <button type="button" style={dialogStyles.button} onClick={sync.disconnect}>{t('停止自动同步')}</button>
            </div>
          </> : supportsDirectoryPicker() ? <>
            <button type="button" style={dialogStyles.button} disabled={sync.picking} onClick={() => void sync.connect()}>{t('连接共享文件夹')}</button>
            <small>{t('每人选择同一个可读写的局域网共享目录。关闭此窗口后，会议页面仍会自动收发。')}</small>
          </> : <small>{t('当前浏览器未提供文件夹读写功能，可继续用下方按钮手动交换。')}</small>)}
          {(report || sync.directory) && <small role={report?.failed && !sync.syncing ? 'alert' : undefined} style={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>
            {sync.syncing ? t('正在检查共享文件夹…') : report?.message ?? t('等待同步')}
          </small>}
          <button type="button" style={dialogStyles.button} disabled={busy} onClick={() => void run(async () => {
            const delta = await exportMeetingDelta(data);
            if (!delta.entries.length) return t('目前还没有起始文件之后的新记录。');
            save(delta, t('会议增量-{0}-{1}.json', delta.meetingId, crypto.randomUUID()));
            return t('已生成 {0} 条记录的增量，包含已合并的发言。', delta.entries.length);
          })}>{t('导出累计增量')}</button>
          {!wps && <label>{t('导入他人的会议增量')}<input type="file" accept=".json,application/json" disabled={busy} style={{ display: 'block', maxWidth: '100%' }}
              onChange={event => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) void run(async () => {
                  if (file.size > MAX_MEETING_BYTES) throw new Error(t('会议文件超过 32 MiB。'));
                  const text = new TextDecoder('utf-8', { fatal: true }).decode(await blobBytes(file));
                  const merged = await importMeetingDelta(data, JSON.parse(text));
                  if (merged.added) await onSave(merged.data, data);
                  return merged.added ? t('已合并 {0} 条新记录。', merged.added) : t('这份增量的记录已全部导入。');
                });
              }} />
          </label>}
        </> : <>
          {commentFeed && <>
            <label><input type="checkbox" checked={commentFeed.ranked} onChange={event => commentFeed.setRanked(event.target.checked)} />{t(' 消息图按赞同数优先排列')}</label>
            {commentFeed.available && commentFeed.modelAvailable && !commentFeed.hosting && <>
              <small>{t('手动挑选弹幕，请用工作台顶部的「直播主持」。从这里跟读会直接上屏。')}</small>
              <label><input type="checkbox" checked={commentFeed.useModel} disabled={commentFeed.active}
                onChange={e => commentFeed.setUseModel(e.target.checked)} />{t(' 本地 AI 判断回复对象和关系')}</label>
              {commentFeed.useModel && <>
                <label><input type="checkbox" checked={commentFeed.countStances} disabled={commentFeed.active}
                  onChange={e => commentFeed.setCountStances(e.target.checked)} />{t(' 将不同观众的明确赞反计入本地统计')}</label>
                <label><input type="checkbox" checked={commentFeed.allowClarifications} disabled={commentFeed.active}
                  onChange={e => commentFeed.setAllowClarifications(e.target.checked)} />{t(' 根据同一观众的澄清自动修正 AI 判断')}</label>
                <small>{t('弹幕直接说就行。AI 可能误判，匿名发言不计票。自动修正只调整 AI 生成的关系，保留原话。')}{commentFeed.active && t('停止跟读后可调整选项。')}</small>
              </>}
            </>}
            <LocalCommentReview data={data} feed={commentFeed} />
            {commentFeed.available && <>
              <button type="button" style={dialogStyles.button} onClick={commentFeed.active ? commentFeed.stop : commentFeed.connect}>
                {commentFeed.active ? t('停止跟读') : t('跟读本地弹幕文件')}</button>
              <small>{t('只选获准展示的评论文件。已有和新增的完整行会直接上屏。平台撤回需要来源同步通知，也可选中弹幕点「所选弹幕下屏」。')}</small>
              {commentFeed.report && <small role="status">{commentFeed.report}</small>}
              {commentFeed.error && <small role="alert">{commentFeed.error}</small>}
            </>}
          </>}
          <p style={{ margin: 0 }}>{t('用空白本地文件或已有的本地发言准备起点。生成后，将同一份起始文件分给每位成员，自己也从“阅览”打开该文件。')}</p>
          <button type="button" disabled={busy} style={dialogStyles.button} onClick={() => void run(async () => {
            const start = await createMeetingStart(data);
            save(start, t('会议起始-{0}.json', start.meeting!.id));
            return t('已生成会议起始文件。请全组打开同一份文件，每人填写自己的本地发言人，再开始发言。');
          })}>{t('生成会议起始文件')}</button>
        </>}
        </>}
        {notice && <span role="status">{notice}</span>}
        {error && <span role="alert">{error}</span>}
      </div>} />
    {feishu?.report.setupRequired && <ActiveMeetingSetup key={feishu.source.baseToken + ':' + feishu.source.tableId} retry={feishu.syncNow} />}
  </>;
}
