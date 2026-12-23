import { useErrorNotice, useTranslation } from '../i18n/useTranslation';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocation, useMatch, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { clearCloudMeetingStorage, closeLegacyInlineViewer, cloudLogoutStamp, cloudViewerProvider, CLOUD_LOGOUT_KEY, CLOUD_LOGOUT_REQUEST, legacyLogoutTarget, rememberLegacyInlineViewer, useCloudViewer, type LegacyLogoutTarget } from '../utils/cloudMeetingAccount';
import { clearPendingWpsDocument } from '../utils/wpsAccessReturn';
import { signOutGitHubHostedAuth } from '../utils/githubHostedAuth';
import PromptModal from './PromptModal';

export default function CloudMeetingLogout({ closeViewers }: { closeViewers: (resetActive: boolean) => void }) {
  const t = useTranslation();
  const navigate = useNavigate(), location = useLocation();
  const { user, logout } = useAuth();
  const [stage, setStage] = useState<'confirm' | 'working' | 'done' | 'error' | null>(null);
  const [includeGonglun, setIncludeGonglun] = useState(false);
  const [wpsAccountAction, setWpsAccountAction] = useState<'visit' | 'stay' | null>(null);
  const [error, setError] = useErrorNotice();
  const busy = useRef(false), observed = useRef(cloudLogoutStamp());
  const pendingLegacy = useRef<LegacyLogoutTarget>();
  const latestLocation = useRef(location);
  latestLocation.current = location;
  const inViewer = location.pathname === '/viewer';
  const cloudViewer = useCloudViewer(location.state);
  const mailEntry = useMatch('/mail/*') !== null;
  const cloudEntry = useMatch('/feishu/*') !== null || mailEntry;
  const active = inViewer && cloudViewer;
  useLayoutEffect(() => {
    if (active) rememberLegacyInlineViewer(location.state, location.state?.viewerInstanceKey ?? location.key);
  }, [active, location.state, location.key]);

  const leaveViews = useCallback(() => {
    if (active) closeLegacyInlineViewer(location.state, location.state?.viewerInstanceKey ?? location.key);
    const leaveCloudRoute = active || cloudEntry;
    flushSync(() => {
      closeViewers(leaveCloudRoute);
      if (leaveCloudRoute) navigate('/', { replace: true, state: null });
    });
    clearPendingWpsDocument();
  }, [active, cloudEntry, closeViewers, navigate, location.state, location.key]);

  const finishLegacyCleanup = useCallback((verifiedId?: string) => {
    // A logout can arrive while the old viewer is still loading its cache,
    // before its WPS hook has registered the ordinary archive ID.
    const current = latestLocation.current;
    if (verifiedId && !active && current.pathname === '/viewer' && current.key === location.key
      && current.state?.viewerCacheRef?.archiveId === verifiedId) {
      flushSync(() => { closeViewers(true); navigate('/', { replace: true, state: null }); });
    }
    clearCloudMeetingStorage(verifiedId);
  }, [active, location.key, closeViewers, navigate]);

  useEffect(() => {
    const request = (event: Event) => {
      if (busy.current) return;
      setIncludeGonglun(Boolean((event as CustomEvent).detail?.includeGonglun));
      const provider = cloudViewerProvider(inViewer ? location.state : undefined);
      setWpsAccountAction(provider === 'wps' && !cloudEntry ? 'visit' : null);
      setStage('confirm');
    };
    const receive = async () => {
      const stamp = cloudLogoutStamp();
      if (!stamp || stamp === observed.current) return;
      observed.current = stamp;
      setWpsAccountAction(null);
      const legacy = legacyLogoutTarget(location.state);
      pendingLegacy.current = legacy;
      leaveViews();
      try {
        const [{ clearGitMeetingTokens }, { forgetCloudMeetingMemory, forgetLegacyWpsArchive }] = await Promise.all([
          import('../utils/gitMeetingSession'), import('../utils/exportViewerCache'),
        ]);
        clearGitMeetingTokens();
        forgetCloudMeetingMemory(legacy);
        const [verifiedId] = await Promise.all([forgetLegacyWpsArchive(legacy), signOutGitHubHostedAuth()]);
        finishLegacyCleanup(verifiedId);
        pendingLegacy.current = undefined;
        setStage(null);
      } catch { setError('本标签页未能清除云端讨论的登录状态，请重试。'); setStage('error'); }
    };
    const storage = (event: StorageEvent) => { if (event.key === CLOUD_LOGOUT_KEY) void receive(); };
    window.addEventListener(CLOUD_LOGOUT_REQUEST, request);
    window.addEventListener('storage', storage);
    window.addEventListener('pageshow', receive);
    return () => {
      window.removeEventListener(CLOUD_LOGOUT_REQUEST, request);
      window.removeEventListener('storage', storage);
      window.removeEventListener('pageshow', receive);
    };
  }, [inViewer, cloudEntry, location.state, leaveViews, finishLegacyCleanup]);

  async function signOut() {
    if (busy.current) return;
    busy.current = true;
    setStage('working');
    try {
      const legacy = pendingLegacy.current ?? legacyLogoutTarget(location.state);
      pendingLegacy.current = legacy;
      leaveViews();
      const [{ clearGitMeetingTokens }, { forgetCloudMeetingArchives, forgetCloudMeetingMemory, forgetLegacyWpsArchive }] = await Promise.all([
        import('../utils/gitMeetingSession'), import('../utils/exportViewerCache'),
      ]);
      clearGitMeetingTokens();
      forgetCloudMeetingMemory(legacy);
      const stamp = crypto.randomUUID();
      observed.current = stamp;
      const results = await Promise.allSettled([
        Promise.resolve().then(() => localStorage.setItem(CLOUD_LOGOUT_KEY, stamp)),
        forgetLegacyWpsArchive(legacy).then(finishLegacyCleanup),
        forgetCloudMeetingArchives(),
        import('../utils/meetingDevice').then(module => module.clearMeetingDevice()),
        signOutGitHubHostedAuth(),
        import('../utils/mailMeeting').then(module => module.logoutMail()),
        includeGonglun && user ? logout() : Promise.resolve(),
      ]);
      const failed = results.find(result => result.status === 'rejected');
      if (failed?.status === 'rejected') throw failed.reason;
      pendingLegacy.current = undefined;
      if (wpsAccountAction === 'visit') window.location.assign('https://account.wps.cn/usercenter/');
      setStage('done');
    } catch (cause) {
      setError(cause instanceof Error ? cause : '清除登录状态失败，请重试。');
      setStage('error');
    } finally { busy.current = false; }
  }

  if (!stage) return null;
  if (stage === 'done') return <PromptModal open title={t('已退出云端讨论')} confirmText={t('完成')}
    onConfirm={() => setStage(null)} message={<>{t('本浏览器已停止同步云端讨论，并已清除讨论缓存、邀请码和访问令牌。')}{wpsAccountAction !== null && <> <a href="https://account.wps.cn/usercenter/">{t('前往 WPS 账号中心退出或切换账号')}</a></>}
    </>} />;
  return <PromptModal open title={includeGonglun ? t('退出登录并清除云端讨论') : t('退出云端讨论')}
    confirmText={stage === 'working' ? t('正在清除…') : stage === 'error' ? t('重新清除') : t('退出并清除')}
    confirmDisabled={stage === 'working'} onConfirm={() => void signOut()}
    onCancel={stage === 'working' ? undefined : () => setStage(null)}
    message={<div style={{ display: 'grid', gap: 10 }}>
      <p>{t('退出后，公论会清除本浏览器中所有云端讨论的缓存、仓库贡献点恢复凭据、发言人信息、邀请码和访问令牌，并停止其他公论标签页的讨论同步。已保存到云端的发言和回复会保留。')}</p>
      {wpsAccountAction !== null && <>
        <label><input type="checkbox" checked={wpsAccountAction === 'visit'} disabled={stage === 'working'}
          onChange={event => setWpsAccountAction(event.target.checked ? 'visit' : 'stay')} />{t(' 同时前往 WPS 账号中心')}</label>
        <small>{t('要退出 WPS 的网页登录，请在账号中心顶部选择「退出账号」。')}</small>
      </>}
      {stage === 'error' && <span role="alert">{error}</span>}
    </div>} />;
}
