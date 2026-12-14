import { useCallback, useContext, useEffect, useState } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { PARTICIPATION_AGREEMENT_VERSION } from '@gonglun/core';
import { ApiError } from '../api/client';
import ParticipationAgreementField from '../components/ParticipationAgreementField';
import PromptModal from '../components/PromptModal';
import { dialogStyles } from '../components/dialogStyles';
import { AutoAuthEntryContext } from '../context/AutoAuthEntryContext';
import { authReturnOptions, authReturnPath, readerExit } from '../utils/authReturnPath';

export default function RegisterPage({ onClose, onLogin, onSuccess, closeText = '返回首页' }: {
  onClose?: () => void;
  onLogin?: () => void;
  onSuccess?: () => void;
  closeText?: string;
} = {}) {
  const { register } = useAuth();
  const autoAuthEntry = useContext(AutoAuthEntryContext);
  const suspended = autoAuthEntry?.suspended ?? false;
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const exit = !onClose && location.pathname === '/register' ? readerExit(location.state) : undefined;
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
    if (!accepted || loading) return;
    const normalizedUsername = username.trim();
    if (!normalizedUsername || !password) { setError('请填写与会者名和密码'); return; }
    if (!/^[a-zA-Z0-9_\u4e00-\u9fa5]{2,30}$/.test(normalizedUsername)) {
      setError('与会者名需为 2-30 位字母、数字、下划线或汉字（不含空格和标点）');
      return;
    }
    setError('');
    setLoading(true);
    try {
      await register(normalizedUsername, password, PARTICIPATION_AGREEMENT_VERSION);
      try { localStorage.setItem('registration-guide-pending', 'true'); }
      catch { /* The optional workbench guide must not obscure a successful registration. */ }
      if (onSuccess) onSuccess();
      else navigate(authReturnPath(location.state), authReturnOptions(location.state));
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 428 && err.code === 'AGREEMENT_REQUIRED') {
        setAccepted(false);
        setError('参与协议版本已更新，请刷新页面后重新阅读。');
      } else setError(err instanceof Error ? err.message : '注册失败，请重试');
    } finally {
      setLoading(false);
    }
  }

  return (
    <PromptModal open title="注册公论" hideActions onConfirm={() => {}} onCancel={close} onClose={close}
      dialogProps={{ style: { width: 'min(400px, 100%)' } }} message={<div style={{ whiteSpace: 'normal' }}>
        {exit && <p className="text-center text-[color:var(--ink-d1d5db)] text-sm mb-6">
          注册后{exit.back ? '打开消息图' : exit.label}，不会自动发布或扣点。
        </p>}
        {error && (
          <div role="alert" className="bg-[color:var(--surface-450a0a)] border border-[color:var(--line-991b1b)] text-[color:var(--ink-fecaca-2)] rounded px-3 py-2 text-sm mb-4">
            {error}
          </div>
        )}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="register-username" className="block text-sm font-medium text-[color:var(--ink-e5e7eb-2)] mb-1">与会者名</label>
            <input
              id="register-username"
              type="text"
              name="username"
              autoComplete="username"
              autoFocus
              value={username}
              onChange={e => setUsername(e.target.value)}
              placeholder="2-30位字母、数字、下划线或汉字"
              className="auth-input"
            />
          </div>
          <div>
            <label htmlFor="register-password" className="block text-sm font-medium text-[color:var(--ink-e5e7eb-2)] mb-1">密码</label>
            <input
              id="register-password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              placeholder="请输入密码"
              className="auth-input"
            />
          </div>
          <ParticipationAgreementField checked={accepted} onChange={setAccepted} />
          <button
            type="submit"
            disabled={loading || !accepted}
            style={{ ...dialogStyles.primaryButton, padding: '9px 14px' }}
            className="w-full disabled:opacity-50 disabled:cursor-wait"
          >
            {loading ? '注册中…' : '注册账户'}
          </button>
        </form>
        <p className="mt-4 text-center text-sm text-[color:var(--ink-9ca3af)]">
          已有账户？{' '}
          {onLogin
            ? <button type="button" onClick={onLogin} className="text-[color:var(--ink-60a5fa-2)] hover:underline font-medium">立即登录</button>
            : <Link to="/login" replace={!!exit} state={location.state} className="text-[color:var(--ink-60a5fa-2)] hover:underline font-medium">立即登录</Link>}
        </p>
        <button type="button" onClick={() => { close(); window.dispatchEvent(new Event('open-export-viewer')); }}
          style={{ ...dialogStyles.button, width: '100%', marginTop: 16 }}>打开讨论或文件</button>
        <button type="button" onClick={close} style={{ ...dialogStyles.button, width: '100%', marginTop: 16 }}>{exit?.label ?? closeText}</button>
      </div>} />
  );
}
