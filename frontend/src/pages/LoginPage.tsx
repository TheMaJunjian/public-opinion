import LanguageSwitcher from '../components/LanguageSwitcher';
import { systemLabel, translate } from '../i18n/messages';
import { useTranslation } from '../i18n/useTranslation';
import { useCallback, useContext, useEffect, useState } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import PromptModal from '../components/PromptModal';
import { dialogStyles } from '../components/dialogStyles';
import { AutoAuthEntryContext } from '../context/AutoAuthEntryContext';
import { authReturnOptions, authReturnPath, readerExit } from '../utils/authReturnPath';
import { PARTICIPATION_AGREEMENT_VERSION } from '@gonglun/core';
import { ApiError } from '../api/client';
import ParticipationAgreementField from '../components/ParticipationAgreementField';
import { DouyinLoginButton, DouyinLoginReturn } from '../components/DouyinLogin';

type LoginProps = {
  onClose?: () => void;
  onRegister?: () => void;
  onSuccess?: () => void;
  closeText?: string;
};
export default function LoginPage(props: LoginProps = {}) {
  const location = useLocation();
  if (location.pathname === '/login' && new URLSearchParams(location.search).has('douyin')) return <DouyinLoginReturn />;
  return <PasswordLogin {...props} />;
}
function PasswordLogin({onClose, onRegister, onSuccess, closeText = translate('返回首页')}: LoginProps) {
  const t = useTranslation();
  const { login } = useAuth();
  const autoAuthEntry = useContext(AutoAuthEntryContext);
  const suspended = autoAuthEntry?.suspended ?? false;
  const navigate = useNavigate();
  const location = useLocation();
  const redirectReason = (location.state as any)?.reason as string | undefined;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [agreementRequired, setAgreementRequired] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const exit = !onClose && location.pathname === '/login' ? readerExit(location.state) : undefined;
  const destination = exit?.path ?? '/';
  const close = useCallback(() => onClose ? onClose() : exit?.back ? navigate(-1) : navigate(destination, {
    replace: true, state: destination === '/' ? null : { returnedFromAuth: true },
  }), [navigate, onClose, destination, exit?.back]);
  useEffect(() => {
    if (suspended) return;
    const dismiss = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [close, suspended]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading || (agreementRequired && !accepted)) return;
    if (!username.trim() || !password) { setError('请填写与会者名和密码'); return; }
    setError('');
    setLoading(true);
    try {
      await login(username.trim(), password, agreementRequired && accepted ? PARTICIPATION_AGREEMENT_VERSION : undefined);
      if (onSuccess) onSuccess();
      else navigate(authReturnPath(location.state), authReturnOptions(location.state));
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 428 && err.code === 'AGREEMENT_REQUIRED') {
        setAgreementRequired(true);
        setAccepted(false);
        setError(accepted ? '参与协议版本已更新，请刷新页面后重新阅读。' : '');
      } else setError(err instanceof Error ? err.message : '登录失败，请重试');
    } finally {
      setLoading(false);
    }
  }

  return (
    <PromptModal open headerAction={<LanguageSwitcher />} title={redirectReason ? t('请先登录') : t('登录公论')} hideActions onConfirm={() => {}} onCancel={close} onClose={close}
      dialogProps={{ style: { width: 'min(400px, 100%)' } }} message={<div style={{ whiteSpace: 'normal' }}>
        <p className="text-center text-[color:var(--ink-d1d5db)] text-sm mb-6">
          {exit ? t('登录后{0}，不会自动发布或扣点。', exit.back ? t('打开消息图') : exit.label) : t('登录您的与会者账户，参与公论')}
        </p>
        {redirectReason && (
          <div role="status" className="bg-[color:var(--surface-451a03)] border border-[color:var(--line-92400e)] text-[color:var(--ink-fde68a-2)] rounded-lg px-3 py-2 text-sm mb-4">
            {systemLabel(redirectReason)}
          </div>
        )}
        {error && (
          <div role="alert" className="bg-[color:var(--surface-450a0a)] border border-[color:var(--line-991b1b)] text-[color:var(--ink-fecaca-2)] rounded-lg px-3 py-2 text-sm mb-4">
            {systemLabel(error)}
          </div>
        )}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="login-username" className="block text-sm font-medium text-[color:var(--ink-e5e7eb-2)] mb-1">{t('与会者名')}</label>
            <input
              id="login-username"
              type="text"
              name="username"
              autoComplete="username"
              autoFocus
              value={username}
              disabled={loading}
              onChange={e => { setUsername(e.target.value); setAgreementRequired(false); setAccepted(false); }}
              placeholder={t('请输入与会者名')}
              className="auth-input"
            />
          </div>
          <div>
            <label htmlFor="login-password" className="block text-sm font-medium text-[color:var(--ink-e5e7eb-2)] mb-1">{t('密码')}</label>
            <input
              id="login-password"
              type="password"
              name="password"
              autoComplete="current-password"
              disabled={loading}
              value={password}
              onChange={e => setPassword(e.target.value)}
              placeholder={t('请输入密码')}
              className="auth-input"
            />
          </div>
          {agreementRequired && <ParticipationAgreementField checked={accepted} onChange={setAccepted} />}
          <button
            type="submit"
            disabled={loading || (agreementRequired && !accepted)}
            style={{ ...dialogStyles.primaryButton, padding: '9px 14px' }}
            className="w-full disabled:opacity-50 disabled:cursor-wait"
          >
            {loading ? t('登录中…') : t('登录')}
          </button>
        </form>
        <DouyinLoginButton disabled={loading} onError={setError} returnTo={authReturnPath(location.pathname === '/login'
          ? location.state : {returnTo: location.pathname + location.search})} />
        <p className="mt-4 text-center text-sm text-[color:var(--ink-9ca3af)]">{t('还没有账户？ ')}{onRegister
            ? <button type="button" onClick={onRegister} className="text-[color:var(--ink-60a5fa-2)] hover:underline font-medium">{t('立即注册')}</button>
            : <Link to="/register" replace={!!exit} state={location.state} className="text-[color:var(--ink-60a5fa-2)] hover:underline font-medium">{t('立即注册')}</Link>}
        </p>
        <button type="button" onClick={() => { close(); window.dispatchEvent(new Event('open-export-viewer')); }}
          style={{ ...dialogStyles.button, width: '100%', marginTop: 16 }}>{t('打开讨论或文件')}</button>
        <button type="button" onClick={close} style={{ ...dialogStyles.button, width: '100%', marginTop: 16 }}>{exit?.label ?? closeText}</button>
      </div>} />
  );
}
