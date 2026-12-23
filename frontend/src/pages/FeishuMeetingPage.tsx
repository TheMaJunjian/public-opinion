import { systemLabel } from '../i18n/messages';
import { useTranslation } from '../i18n/useTranslation';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import FeishuDocumentChooser from '../components/FeishuDocumentChooser';
import FeishuSetupDialog from '../components/FeishuSetupDialog';
import { dialogStyles } from '../components/dialogStyles';
import { useAuth } from '../context/AuthContext';
import { claimFeishuDocumentOpen, clearPendingFeishuDocumentOpen, feishuJoinPath, inviteFromFeishuHash, pendingFeishuDocumentOpen, sourceFromFeishuSearch } from '../utils/feishuInvitation';
import { feishuDocumentAccessUrl, isFeishuDocumentAccessError, rememberFeishuDocumentHost } from '../utils/feishuDocumentAccess';
import { isFeishuSetupRequired } from '../utils/feishuSetup';
import { getFeishuInvite, parseFeishuInvite, setFeishuInvite, type FeishuMeetingSource } from '../utils/feishuMeetingSource';
import { readFeishuMeetingStart } from '../utils/feishuMeetingTransport';
import { prepareMeetingViewer } from '../utils/prepareMeetingViewer';
import { createExportViewerState } from '../utils/exportViewerSession';
import '../components/ExportViewerModal.css';

function JoinTable({ source }: { source: FeishuMeetingSource }) {
  const t = useTranslation();
  const { user, loading } = useAuth();
  const { hash, search, state } = useLocation();
  const navigate = useNavigate();
  const path = feishuJoinPath(source);
  const [error, setError] = useState<string>(state?.inviteError ?? (state?.feishuSetupRequired ? '本站尚未配置飞书会议存储。' : state?.feishuDocumentAccess ? '飞书应用尚未取得这张表的访问权限。' : ''));
  const [setup, setSetup] = useState<'open' | 'dismissed' | null>(state?.feishuSetupRequired ? 'open' : null);
  const [documentAccess, setDocumentAccess] = useState(state?.feishuDocumentAccess === true);
  const [inviteRequired, setInviteRequired] = useState(state?.feishuInviteRequired ?? (Boolean(state?.inviteError) && !state?.feishuDocumentAccess && !state?.feishuSetupRequired));
  const [inviteInput, setInviteInput] = useState(() => getFeishuInvite(source) ?? '');
  const [attempt, setAttempt] = useState(0);
  const requestedPath = '/feishu' + search;
  const accountId = user?.id;
  const { baseToken, tableId } = source;
  useEffect(() => {
    const table = { kind: 'feishu' as const, baseToken, tableId };
    rememberFeishuDocumentHost(table, new URLSearchParams(search).get('host'));
    if (hash) {
      let inviteError: string | undefined;
      try {
        setFeishuInvite(table, inviteFromFeishuHash(hash));
      } catch (cause) { inviteError = cause instanceof Error ? cause.message : t('邀请码无效。'); }
      navigate(path, { replace: true, state: inviteError ? { inviteError } : null });
      return;
    }
    if (loading || (!state?.feishuSetupRequired && (state?.inviteError || state?.feishuDocumentAccess) && attempt === 0)) return;
    if (!accountId) {
      const returnTo = pendingFeishuDocumentOpen(requestedPath) ? requestedPath : path;
      navigate('/login', { replace: true, state: { returnTo, reason: t('登录公论后即可打开这张飞书表的讨论。') } });
      return;
    }
    if (state?.feishuSetupRequired && attempt === 0) return;
    const intent = claimFeishuDocumentOpen(requestedPath, accountId, table);
    const invite = getFeishuInvite(table);
    if (intent?.generatedInvite && invite) setInviteInput(invite);
    const controller = new AbortController();
    const { signal } = controller;
    setError('');
    setDocumentAccess(false);
    setSetup(null);
    void (async () => {
      const start = await readFeishuMeetingStart(table, invite, signal,
        intent?.privateMeeting && invite ? { initialize: true, privateMeeting: true }
          : intent && !invite && !intent.privateMeeting ? { initialize: true } : undefined);
      signal.throwIfAborted();
      clearPendingFeishuDocumentOpen(requestedPath, accountId);
      const { data, navigation } = await prepareMeetingViewer(start, table, signal);
      signal.throwIfAborted();
      window.dispatchEvent(new Event('prepare-export-viewer'));
      navigate('/viewer', { replace: true, state: createExportViewerState(data, navigation) });
    })().catch(cause => {
      if (signal.aborted) return;
      if (intent?.privateMeeting && cause?.code === 'FEISHU_ALREADY_PUBLIC') {
        clearPendingFeishuDocumentOpen(requestedPath, accountId);
        if (intent.generatedInvite && getFeishuInvite(table) === invite) {
          setFeishuInvite(table); setInviteInput('');
        }
      }
      setDocumentAccess(isFeishuDocumentAccessError(cause));
      setSetup(isFeishuSetupRequired(cause) ? 'open' : null);
      setInviteRequired(cause?.code === 'FEISHU_INVITE_REQUIRED');
      setError(cause instanceof Error ? cause.message.replace(/\s*\[FEISHU_[A-Z_]+\]$/, '') : t('无法连接这张飞书表，请重试。'));
    });
    return () => controller.abort();
  }, [hash, search, path, requestedPath, loading, accountId, navigate, baseToken, tableId, state, attempt]);

  return <>{error ? <>
    <p role="alert" className="viewer-source-error">{systemLabel(error)}</p>
    {setup && <>
      <button type="button" style={dialogStyles.button} onClick={() => setSetup('open')}>{t('查看飞书配置步骤')}</button>
      <FeishuSetupDialog open={setup === 'open' && !!accountId && !loading} onClose={() => setSetup('dismissed')}
        retryMessage={attempt ? t('服务端仍未启用飞书会议存储，请确认填写凭证后已重新启动服务。') : undefined}
        onRetry={() => { setSetup(null); setAttempt(value => value + 1); }} />
    </>}
    {documentAccess && <>
      <p>{t('请表主为本站使用的飞书应用授予该表的读写和字段管理权限，完成后回到此页。')}</p>
      <a href={feishuDocumentAccessUrl(source)} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{t('在飞书登录或申请权限')}</a>
    </>}
    <form className="cloud-source-form" onSubmit={event => {
      event.preventDefault();
      try {
        if (inviteRequired) {
          const corrected = parseFeishuInvite(inviteInput);
          if (corrected !== getFeishuInvite(source)) clearPendingFeishuDocumentOpen(requestedPath, accountId);
          setFeishuInvite(source, corrected);
        }
        setAttempt(value => value + 1);
      }
      catch (cause) { setError(cause instanceof Error ? cause.message : t('请检查邀请码。')); }
    }}>
      {inviteRequired && <details open><summary>{t('使用已有邀请码')}</summary><label className="cloud-source-label">{t('邀请码（可选）')}<input type="password" autoComplete="off" style={dialogStyles.input} value={inviteInput}
          onChange={event => setInviteInput(event.target.value)} placeholder={t('使用普通表链接时可留空')} />
      </label></details>}
      <button type="submit" style={dialogStyles.primaryButton}>{documentAccess ? t('完成授权后重试') : t('重新打开')}</button>
    </form>
    <Link to="/feishu">{t('选择其他飞书表')}</Link>
  </> : <p role="status">{t('正在连接飞书讨论…')}</p>}</>;
}

export default function FeishuMeetingPage() {
  const t = useTranslation();
  const location = useLocation();
  const source = location.pathname === '/feishu' ? sourceFromFeishuSearch(location.search) : undefined;
  return <section className="viewer-source feishu-meeting-entry" aria-labelledby="feishu-join-title">
    <h2 id="feishu-join-title">{t('加入飞书讨论')}</h2>
    {source ? <JoinTable key={location.key} source={source} /> : <>
      {(location.pathname !== '/feishu' || location.search) && <p role="alert">{t('这个链接缺少飞书数据表信息。请粘贴组织者发来的表地址或公论邀请链接。')}</p>}
      <FeishuDocumentChooser expanded />
    </>}
    <Link to="/">{t('返回首页')}</Link>
  </section>;
}
