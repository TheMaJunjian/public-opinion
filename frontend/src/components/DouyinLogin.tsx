import { translate } from '../i18n/messages';
import { useErrorNotice, useTranslation } from '../i18n/useTranslation';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { discussionReturnPath, PARTICIPATION_AGREEMENT_VERSION } from '@gonglun/core';
import { getDouyinStatus, startDouyinLogin, type DouyinStatus } from '../api/client';
import { useAuth } from '../context/AuthContext';
import PromptModal from './PromptModal';
import ParticipationAgreementField from './ParticipationAgreementField';
import { dialogStyles } from './dialogStyles';

const buttonStyle = {...dialogStyles.button, width: '100%', marginTop: 12};
function useDouyinStatus() {
  const [status, setStatus] = useState<DouyinStatus | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    if (window.location.protocol !== 'file:') {
      getDouyinStatus(controller.signal).then(value => {
        if (!controller.signal.aborted) setStatus(value);
      }).catch(() => { if (!controller.signal.aborted) setStatus({enabled: false}); });
    }
    return () => controller.abort();
  }, []);
  return status;
}

export function DouyinLoginButton({returnTo, disabled, onError}: {
  returnTo: string; disabled: boolean; onError: (message: string) => void;
}) {
  const t = useTranslation();
  const status = useDouyinStatus();
  const [opening, setOpening] = useState(false);
  if (!status?.enabled) return null;
  async function open() {
    setOpening(true);
    try {
      const {url} = await startDouyinLogin(returnTo, import.meta.env.PROD || window.location.hash.startsWith('#/'));
      window.location.assign(url);
    } catch (error) {
      onError(error instanceof Error ? error.message : t('无法打开抖音授权'));
      setOpening(false);
    }
  }
  return <button type="button" style={buttonStyle} disabled={opening || disabled} onClick={open}>
    {opening ? t('正在打开抖音…') : t('使用抖音账号登录')}
  </button>;
}

const failures: Record<string,string> = {
  get cancelled() { return translate('你已取消抖音授权。'); }, get failed() { return translate('未能验证抖音授权，请重新登录。'); }, get expired() { return translate('抖音授权已过期，请重新登录。'); },
};
export function DouyinLoginReturn() {
  const t = useTranslation();
  const status = useDouyinStatus();
  const {loginWithDouyin} = useAuth();
  const navigate = useNavigate();
  const query = new URLSearchParams(useLocation().search);
  const result = query.get('douyin') ?? '';
  const pending = result === 'confirmed' ? status?.pending : null;
  const returnTo = discussionReturnPath(pending?.returnTo ?? query.get('returnTo'));
  const retry = () => navigate('/login', {replace:true, state:{returnTo}});
  const [name, setName] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useErrorNotice();
  const failure = result === 'confirmed' ? (status && !pending ? failures.expired : '') :
    (Object.hasOwn(failures, result) ? failures[result] : failures.expired);
  async function complete(event: React.FormEvent) {
    event.preventDefault();
    if (!pending || busy || (pending.needsAgreement && !accepted)) return;
    setBusy(true);
    try {
      await loginWithDouyin(pending.name ?? name.trim(), accepted ? PARTICIPATION_AGREEMENT_VERSION : undefined);
      if (!pending.name) localStorage.setItem('registration-guide-pending', 'true');
      navigate(returnTo, {replace:true});
    } catch (cause) {
      setError(cause instanceof Error ? cause : '登录失败，请重试');
      setBusy(false);
    }
  }
  return <PromptModal open title={t('通过抖音进入公论')} hideActions onConfirm={() => {}} onCancel={retry} onClose={retry}
    dialogProps={{style:{width:'min(400px, 100%)'}}} message={<div style={{whiteSpace:'normal'}}>
      {failure ? <p role="alert">{failure}</p> : !pending ? <p role="status">{t('正在确认抖音授权…')}</p> :
        <form onSubmit={complete} className="space-y-4">
          {pending.name ? <p>{t('已识别与会者「{0}」', pending.name)}</p> : <label className="block">{t('选择你在讨论中使用的与会者名')}<input className="auth-input mt-1" value={name} onChange={e => setName(e.target.value)} minLength={2}
              maxLength={40} required autoComplete="off" autoFocus disabled={busy} />
          </label>}
          {pending.needsAgreement && <ParticipationAgreementField checked={accepted} onChange={setAccepted} />}
          {error && <p role="alert">{error}</p>}
          <button type="submit" className="w-full" style={dialogStyles.primaryButton}
            disabled={busy || (!pending.name && name.trim().length < 2) || (pending.needsAgreement && !accepted)}>
            {busy ? t('登录中…') : t('进入讨论')}
          </button>
        </form>}
      <button type="button" style={buttonStyle} onClick={retry} disabled={busy}>{t('返回登录')}</button>
    </div>} />;
}
